// SPDX-License-Identifier: AGPL-3.0-or-later

package dev.openzigs.onyourleft;

import android.content.ActivityNotFoundException;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.OutputStream;

/**
 * A file saved where the rider chooses (#5064): Android's own save screen.
 *
 * <p>One method, {@code save}: it offers the page's {@code name}, and once the rider has chosen a
 * place it writes the page's {@code data} (base64) there and answers {@code saved: true}. A rider
 * who leaves without choosing is {@code saved: false}, and a write that failed is a rejection.
 * {@code apps/mobile/src/save-file/} is the other side of this bridge. It answers no path, so a
 * page learns only whether the file was saved.
 *
 * <p>The Storage Access Framework hands back the one document the rider named, so no storage
 * permission is asked for or declared, on any Android this app runs on.
 *
 * <p>⚠️ The bytes are held here and never in Capacitor's saved call. {@code
 * Plugin.startActivityForResult} keeps the call's options in the activity's saved state while the
 * other screen is up, and a long ride's file is more than Android lets a saved state hold, which
 * is a crash. So this registers its own launcher. If Android kills the app behind the save screen,
 * the page that asked is gone with its bytes, and the empty document is deleted.
 *
 * <p>⚠️ The rider may choose a file they already have. A failed save deletes only a document that was
 * empty when it was handed over, which is what the save screen makes; anything else is the rider's.
 *
 * <p>⚠️ CI does not build Android. Saving on a real device, and replacing a longer file there, is
 * the owner's device check.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    /**
     * Any kind of file: the name carries the extension. Android adds an extension of its own to a
     * name whose type it knows and disagrees with, and it knows none for a ride file.
     */
    static final String ANY_FILE = "application/octet-stream";

    private ActivityResultLauncher<String> chooser;

    /** The save the chooser is open for, and what it will write. Read and set on the main thread. */
    private PluginCall waiting;

    private byte[] contents;

    /** Runs while the activity is being created, which is when a launcher may be registered. */
    @Override
    public void load() {
        chooser =
                getBridge()
                        .registerForActivityResult(
                                new ActivityResultContracts.CreateDocument(ANY_FILE), this::chosen);
    }

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null) {
            call.reject("No file");
            return;
        }
        byte[] decoded;
        try {
            decoded = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException malformed) {
            call.reject("No file");
            return;
        }
        getActivity()
                .runOnUiThread(
                        () -> {
                            if (waiting != null) {
                                call.reject("Another file is being saved");
                                return;
                            }
                            waiting = call;
                            contents = decoded;
                            try {
                                chooser.launch(name);
                            } catch (ActivityNotFoundException none) {
                                waiting = null;
                                contents = null;
                                call.reject("No screen to save with");
                            }
                        });
    }

    /** The rider chose a place, or left: {@code place} is null. */
    private void chosen(Uri place) {
        PluginCall call = waiting;
        byte[] bytes = contents;
        waiting = null;
        contents = null;
        if (place == null) {
            if (call != null) {
                call.resolve(new JSObject().put("saved", false));
            }
            return;
        }
        // Off the main thread: the place chosen may be a slow one.
        getBridge()
                .execute(
                        () -> {
                            // Asked before the write, which empties the file it is given.
                            boolean empty = isEmpty(place);
                            if (call == null || bytes == null) {
                                if (empty) discard(place);
                                return;
                            }
                            try {
                                write(place, bytes);
                            } catch (IOException | RuntimeException failed) {
                                if (empty) discard(place);
                                call.reject("The file could not be written");
                                return;
                            }
                            call.resolve(new JSObject().put("saved", true));
                        });
    }

    private void write(Uri place, byte[] bytes) throws IOException {
        // Not "w": the rider may replace a longer file, and "w" can leave its end after this one.
        try (OutputStream out =
                getContext().getContentResolver().openOutputStream(place, "wt")) {
            if (out == null) {
                throw new IOException("No stream");
            }
            out.write(bytes);
        }
    }

    /**
     * Whether the document says it holds nothing. One that does not say, or that cannot be asked, is
     * taken for a file of the rider's: an empty file left behind is the smaller harm.
     */
    private boolean isEmpty(Uri place) {
        try (Cursor row =
                getContext()
                        .getContentResolver()
                        .query(place, new String[] {OpenableColumns.SIZE}, null, null, null)) {
            return row != null && row.moveToFirst() && !row.isNull(0) && row.getLong(0) == 0;
        } catch (RuntimeException unanswered) {
            return false;
        }
    }

    /** Delete the document the save screen made, so a failed save leaves no empty ride file. */
    private void discard(Uri place) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), place);
        } catch (IOException | RuntimeException kept) {
            // Not every place allows it. The page is told the save failed either way.
        }
    }
}
