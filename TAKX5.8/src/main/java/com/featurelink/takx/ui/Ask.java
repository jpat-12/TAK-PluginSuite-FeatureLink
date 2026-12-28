package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;

import javax.swing.BorderFactory;
import javax.swing.JComponent;
import javax.swing.JDialog;
import javax.swing.JPanel;
import javax.swing.KeyStroke;
import javax.swing.SwingUtilities;
import java.awt.BorderLayout;
import java.awt.Component;
import java.awt.Dialog;
import java.awt.Dimension;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Questions that need an answer before anything else goes on, as a dialog in FeatureLink's look.
 * All of these block and must run on the event thread. Closing the dialog is always the safe answer.
 */
final class Ask {

    private static final int WIDTH_PX = 440;

    private final Column content = new Column(12);
    private ActionButton first;
    private JDialog dialog;

    Ask(String title, String text) {
        content.setBorder(BorderFactory.createEmptyBorder(20, 20, 20, 20));
        content.add(TextBlock.heading(title));
        for (String paragraph : text.lines().toList()) content.add(TextBlock.quiet(paragraph));
    }

    Column content() {
        return content;
    }

    void add(JComponent part) {
        content.add(part);
    }

    /** The answer the dialog opens on, so Enter picks it. */
    void focus(ActionButton button) {
        first = button;
        Theme.announceFocus(button);
    }

    void close() {
        if (dialog != null) dialog.dispose();
    }

    private void show(Component parent) {
        dialog = new JDialog(SwingUtilities.getWindowAncestor(parent), "FeatureLink",
                Dialog.ModalityType.APPLICATION_MODAL);
        dialog.setDefaultCloseOperation(JDialog.DISPOSE_ON_CLOSE);
        JPanel ground = new JPanel(new BorderLayout());
        ground.setBackground(Theme.GROUND);
        ground.setPreferredSize(new Dimension(WIDTH_PX, content.heightFor(WIDTH_PX)));
        ground.add(content);
        dialog.setContentPane(ground);
        dialog.getRootPane().registerKeyboardAction(e -> close(), KeyStroke.getKeyStroke("ESCAPE"),
                JComponent.WHEN_IN_FOCUSED_WINDOW);
        // Before pack: afterwards it can change the size of the window's frame.
        dialog.setResizable(false);
        dialog.pack();
        dialog.setLocationRelativeTo(parent);
        if (first != null) SwingUtilities.invokeLater(first::requestFocusInWindow);
        dialog.setVisible(true);
    }

    /** What the dialog for sending the ArcGIS sign-in to another host says. */
    static Ask tokenHost(String host, String portalHost, String purpose, Runnable allow) {
        Ask ask = new Ask("Send your ArcGIS sign-in to another host?",
                "\"" + purpose + "\" is on " + host + ". That is not the ArcGIS portal you signed in to ("
                        + portalHost + ").\n"
                        + "If you allow it, " + host + " gets your ArcGIS sign-in token with every request for this "
                        + "and any other layer there. Only allow it if you trust " + host + ".");
        ActionButton no = ActionButton.of(ActionButton.Kind.MAIN, null, "Don't send", ask::close);
        ask.add(new ButtonRow(48, ActionButton.of(ActionButton.Kind.DANGER, null, "Send sign-in", () -> {
            allow.run();
            ask.close();
        }), no));
        ask.focus(no);
        return ask;
    }

    static boolean tokenHost(Component parent, String host, String portalHost, String purpose) {
        AtomicReference<Boolean> allowed = new AtomicReference<>(false);
        tokenHost(host, portalHost, purpose, () -> allowed.set(true)).show(parent);
        return allowed.get();
    }

    static void remove(Component parent, ArcGISLayer layer, Runnable remove) {
        removeQuestion(layer, remove).show(parent);
    }

    static Ask removeQuestion(ArcGISLayer layer, Runnable remove) {
        Ask ask = new Ask("Remove this layer?", LayerText.isPrivate(layer)
                ? "\"" + layer.name + "\" goes away on this device only. It stays in your ArcGIS account."
                : "\"" + layer.name + "\" and its markers go away on this device.");
        ActionButton cancel = ActionButton.of(ActionButton.Kind.RAISED, null, "Cancel", ask::close);
        ask.add(new ButtonRow(48, ActionButton.of(ActionButton.Kind.DANGER, LineIcon.TRASH, "Remove", () -> {
            ask.close();
            remove.run();
        }), cancel));
        ask.focus(cancel);
        return ask;
    }

    static void keepOrDelete(Component parent, Runnable keep, Runnable delete) {
        keepOrDeleteQuestion(keep, delete).show(parent);
    }

    static Ask keepOrDeleteQuestion(Runnable keep, Runnable delete) {
        Ask ask = new Ask("Keep or delete your position?", "Both stop sending your position.\n"
                + "Keep: your last position stays on the layer, so incident command can still see it or use it "
                + "in the after action review.\n"
                + "Delete: every position this computer sent to the current layer is removed. This can't be undone.");
        ActionButton keepIt = ActionButton.of(ActionButton.Kind.MAIN, null, "Keep", () -> {
            ask.close();
            keep.run();
        });
        ask.add(new ButtonRow(48, keepIt, ActionButton.of(ActionButton.Kind.DANGER, LineIcon.TRASH, "Delete", () -> {
            ask.close();
            delete.run();
        }), ActionButton.of(ActionButton.Kind.RAISED, null, "Cancel", ask::close)));
        ask.focus(keepIt);
        return ask;
    }

    /** One button for each layer; null when the person closes the dialog. */
    static ArcGISLayer layer(Component parent, String prompt, List<ArcGISLayer> layers) {
        AtomicReference<ArcGISLayer> picked = new AtomicReference<>();
        Ask ask = new Ask(prompt, "");
        Column list = new Column(8);
        for (ArcGISLayer l : layers) {
            list.add(ActionButton.of(ActionButton.Kind.RAISED, null, l.name, () -> {
                picked.set(l);
                ask.close();
            }));
        }
        Scroll scroll = new Scroll(list, Theme.GROUND);
        scroll.setPreferredSize(new Dimension(WIDTH_PX - 40, Math.min(312, layers.size() * 52 - 8)));
        ask.add(scroll);
        ask.add(ActionButton.of(ActionButton.Kind.LINK, null, "Cancel", ask::close));
        ask.show(parent);
        return picked.get();
    }

    static Integer seconds(Component parent, String name, int current, int min, int max) {
        AtomicReference<Integer> picked = new AtomicReference<>();
        Ask ask = new Ask(name, min == 0 ? "0 turns it off." : "At least " + min + " seconds.");
        Field field = Field.line("Seconds", String.valueOf(current));
        TextBlock wrong = TextBlock.wrapping(Theme.Weight.REGULAR, 16, Theme.DANGER,
                "Type a whole number from " + min + " to " + max + ".");
        wrong.setVisible(false);
        Runnable save = () -> {
            Integer value = LayerText.wholeNumber(field.text(), min, max);
            if (value == null) {
                wrong.setVisible(true);
                ask.dialog.getContentPane().setPreferredSize(
                        new Dimension(WIDTH_PX, ask.content.heightFor(WIDTH_PX)));
                ask.dialog.pack();
                field.input.requestFocusInWindow();
                return;
            }
            picked.set(value);
            ask.close();
        };
        field.input.registerKeyboardAction(e -> save.run(), KeyStroke.getKeyStroke("ENTER"), JComponent.WHEN_FOCUSED);
        ask.add(field);
        ask.add(wrong);
        ask.add(new ButtonRow(48, ActionButton.of(ActionButton.Kind.MAIN, null, "Save", save),
                ActionButton.of(ActionButton.Kind.RAISED, null, "Cancel", ask::close)));
        ask.show(parent);
        return picked.get();
    }

    /** For a computer where the browser can't be opened from here. */
    static void openYourself(Component parent, String url) {
        Ask ask = new Ask("Open this link in a browser", "FeatureLink could not open your browser.");
        Field link = Field.area("Link", 110);
        link.input.setText(url);
        link.input.setEditable(false);
        link.input.setCaretPosition(0);
        ask.add(link);
        ActionButton copy = ActionButton.of(ActionButton.Kind.MAIN, LineIcon.COPY, "Copy link", () ->
                Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(url), null));
        ask.add(new ButtonRow(48, copy, ActionButton.of(ActionButton.Kind.RAISED, null, "Close", ask::close)));
        ask.focus(copy);
        ask.show(parent);
    }
}
