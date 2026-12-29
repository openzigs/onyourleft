// SPDX-License-Identifier: AGPL-3.0-or-later

package dev.openzigs.onyourleft;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Base64;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * A file saved where the rider chooses (#5064, #5068): Android's own save screen.
 *
 * <p>The page hands a file over in parts, so that it never holds a whole one: {@code begin} names it
 * and answers an {@code id}, {@code append} adds base64 {@code data}, and {@code finish} opens the
 * save screen and copies the file to the place the rider chooses. It answers {@code saved: true} once
 * that copy is on the disk, {@code saved: false} for a rider who leaves without choosing, and rejects
 * a write that failed. {@code discard} forgets a file the page gave up on. {@code
 * apps/mobile/src/save-file/} is the other side of this bridge. It answers no path, so a page learns
 * only whether the file was saved.
 *
 * <p>Until it is saved a file is in a folder of this app's own cache, which no other app can read and
 * no backup copies. It is deleted whichever way a save ends, and {@link #load} empties the folder for
 * one the app was killed in the middle of.
 *
 * <p>The Storage Access Framework hands back the one document the rider named, so no storage
 * permission is asked for or declared, on any Android this app runs on.
 *
 * <p>⚠️ The bytes never go in Capacitor's saved call. {@code Plugin.startActivityForResult} keeps the
 * call's options in the activity's saved state while the other screen is up, and a long ride's file is
 * more than Android lets a saved state hold, which is a crash. So this registers its own launcher. If
 * Android kills the app behind the save screen, the page that asked is gone with its file, and the
 * empty document is deleted.
 *
 * <p>⚠️ The rider may choose a file they already have. A failed save deletes only a document that was
 * empty when it was handed over, which is what the save screen makes; anything else is the rider's.
 *
 * <p>⚠️ CI does not build Android. Saving on a real device, and replacing a longer file there, is
 * the owner's device check.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    /** What a file is when Android knows no type for its extension, as for a {@code .fit}. */
    static final String ANY_FILE = "application/octet-stream";

    /** The folder in this app's cache that holds a file until it is saved. */
    private static final String FOLDER = "save-file";

    /** A file the page is still handing over. */
    private static final class Part {
        final String name;
        final File file;
        final FileOutputStream out;

        Part(String name, File file) throws IOException {
            this.name = name;
            this.file = file;
            this.out = new FileOutputStream(file);
        }
    }

    /** By the id the page was given. Every plugin method runs on Capacitor's one plugin thread. */
    private final Map<String, Part> open = new HashMap<>();

    private ActivityResultLauncher<String> chooser;

    /** The save the chooser is open for, and the file it will copy. Read and set on the main thread. */
    private PluginCall waiting;

    private File contents;

    /** Runs while the activity is being created, which is when a launcher may be registered. */
    @Override
    public void load() {
        chooser = getBridge().registerForActivityResult(new CreateNamed(), this::chosen);
        File[] left = folder().listFiles();
        if (left != null) {
            for (File each : left) each.delete();
        }
    }

    private File folder() {
        return new File(getContext().getCacheDir(), FOLDER);
    }

    @PluginMethod
    public void begin(PluginCall call) {
        String name = call.getString("name");
        if (name == null) {
            call.reject("No file");
            return;
        }
        String id = UUID.randomUUID().toString();
        try {
            File folder = folder();
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No folder");
            open.put(id, new Part(name, new File(folder, id)));
        } catch (IOException failed) {
            call.reject("The file could not be written");
            return;
        }
        call.resolve(new JSObject().put("id", id));
    }

    @PluginMethod
    public void append(PluginCall call) {
        Part part = open.get(call.getString("id"));
        String data = call.getString("data");
        if (part == null || data == null) {
            call.reject("No file");
            return;
        }
        try {
            part.out.write(Base64.decode(data, Base64.DEFAULT));
        } catch (IllegalArgumentException malformed) {
            call.reject("No file");
            return;
        } catch (IOException failed) {
            call.reject("The file could not be written");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void discard(PluginCall call) {
        Part part = open.remove(call.getString("id"));
        if (part != null) {
            close(part);
            part.file.delete();
        }
        call.resolve();
    }

    @PluginMethod
    public void finish(PluginCall call) {
        Part part = open.remove(call.getString("id"));
        if (part == null) {
            call.reject("No file");
            return;
        }
        if (!close(part)) {
            part.file.delete();
            call.reject("The file could not be written");
            return;
        }
        getActivity()
                .runOnUiThread(
                        () -> {
                            if (waiting != null) {
                                part.file.delete();
                                call.reject("Another file is being saved");
                                return;
                            }
                            waiting = call;
                            contents = part.file;
                            try {
                                chooser.launch(part.name);
                            } catch (ActivityNotFoundException none) {
                                waiting = null;
                                contents = null;
                                part.file.delete();
                                call.reject("No screen to save with");
                            }
                        });
    }

    private static boolean close(Part part) {
        try {
            part.out.close();
            return true;
        } catch (IOException failed) {
            return false;
        }
    }

    /** The rider chose a place, or left: {@code place} is null. */
    private void chosen(Uri place) {
        PluginCall call = waiting;
        File file = contents;
        waiting = null;
        contents = null;
        if (place == null) {
            if (file != null) file.delete();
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
                            if (call == null || file == null) {
                                if (empty) discard(place);
                                return;
                            }
                            try {
                                write(place, file);
                            } catch (IOException | RuntimeException failed) {
                                if (empty) discard(place);
                                call.reject("The file could not be written");
                                return;
                            } finally {
                                file.delete();
                            }
                            call.resolve(new JSObject().put("saved", true));
                        });
    }

    private void write(Uri place, File file) throws IOException {
        // Not "w": the rider may replace a longer file, and "w" can leave its end after this one.
        try (InputStream in = new FileInputStream(file);
                OutputStream out =
                        getContext().getContentResolver().openOutputStream(place, "wt")) {
            if (out == null) {
                throw new IOException("No stream");
            }
            byte[] some = new byte[64 * 1024];
            for (int count = in.read(some); count != -1; count = in.read(some)) {
                out.write(some, 0, count);
            }
            out.flush();
            if (out instanceof FileOutputStream) settle((FileOutputStream) out);
        }
    }

    /**
     * Wait until the bytes are on the disk, so that a full or removed card is a failed save and not a
     * saved one. A place that is no disk, such as a cloud app's pipe, answers {@code EINVAL}: it has
     * been handed every byte, and says no more than that.
     */
    private static void settle(FileOutputStream out) throws IOException {
        try {
            Os.fsync(out.getFD());
        } catch (ErrnoException failed) {
            if (failed.errno != OsConstants.EINVAL) throw new IOException("Not written");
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

    /**
     * Android's save screen, asked for a file of the type Android itself gives the name's extension.
     * It puts an extension of its own on a name whose type it knows and was not told.
     */
    private static final class CreateNamed extends ActivityResultContracts.CreateDocument {
        CreateNamed() {
            super(ANY_FILE);
        }

        @Override
        public Intent createIntent(Context context, String name) {
            String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            String known = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
            return super.createIntent(context, name).setType(known == null ? ANY_FILE : known);
        }
    }
}
