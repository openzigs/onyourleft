// SPDX-License-Identifier: AGPL-3.0-or-later

package dev.openzigs.onyourleft;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.PersistableBundle;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * A clipboard copy marked sensitive: the recovery codes' Copy (#3788).
 *
 * <p>One method, {@code copy}: the page's {@code text} goes on the clipboard with
 * {@link ClipDescription#EXTRA_IS_SENSITIVE} set in the clip description's extras, so Android 13
 * and later hide the copied-text preview and keep the text out of the keyboard's clipboard
 * suggestions. Before Android 13 the same extra is set, which some keyboards read.
 * {@code apps/mobile/src/sensitive-clipboard/} is the other side of this bridge, and
 * {@code apps/web/src/views/RecoveryCodes.tsx} calls it inside a shell.
 *
 * <p>It reads {@code text} and nothing else, never reads the clipboard, and answers nothing but
 * success, so a page cannot use it to learn what is on the clipboard.
 *
 * <p>⚠️ CI does not build Android. Whether a real keyboard shows no preview and no suggestion is
 * the owner's device check.
 */
@CapacitorPlugin(name = "SensitiveClipboard")
public class SensitiveClipboardPlugin extends Plugin {

    /**
     * The value of {@link ClipDescription#EXTRA_IS_SENSITIVE}, which Android 13 added. Written out
     * so that one line serves every release this app runs on.
     */
    static final String IS_SENSITIVE = "android.content.extra.IS_SENSITIVE";

    /** What the clip is called. A label, never the text. */
    static final String LABEL = "On Your Left";

    @PluginMethod
    public void copy(PluginCall call) {
        String text = call.getString("text");
        if (text == null) {
            call.reject("No text");
            return;
        }
        ClipboardManager clipboard =
                (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null) {
            call.reject("No clipboard");
            return;
        }
        ClipData clip = ClipData.newPlainText(LABEL, text);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean(IS_SENSITIVE, true);
        clip.getDescription().setExtras(extras);
        clipboard.setPrimaryClip(clip);
        call.resolve();
    }
}
