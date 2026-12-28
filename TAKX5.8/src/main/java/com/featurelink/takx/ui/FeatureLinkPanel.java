package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkConstants;
import com.featurelink.takx.FeatureLinkController;
import com.featurelink.takx.UpdateCheck;
import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.util.Log;

import javax.swing.JComponent;
import javax.swing.JPanel;
import javax.swing.KeyStroke;
import javax.swing.SwingUtilities;
import javax.swing.Timer;
import java.awt.AWTEvent;
import java.awt.Component;
import java.awt.Desktop;
import java.awt.Dimension;
import java.awt.EventQueue;
import java.awt.KeyboardFocusManager;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.awt.event.FocusEvent;
import java.awt.event.MouseEvent;
import java.net.URI;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * The FeatureLink panel docked in TAKX: the tabs Layers and My position, the pages opened from
 * them, and a line at the bottom for what happened last. The same design as the ATAK and WinTAK
 * plugins. Everything here except the {@link FeatureLinkController.Listener} methods runs on the
 * event thread.
 */
public final class FeatureLinkPanel extends JPanel implements FeatureLinkController.Listener {

    static final int WIDTH_PX = 420;

    /** Keeps "1 min ago" true while nothing else changes. */
    private static final int CLOCK_MS = 20_000;

    private final FeatureLinkController controller;
    private final TabBar tabs = new TabBar(this::openLayers, this::openPosition, this::openAccount);
    private final LayersPage layers;
    private final PositionPage position;
    /** Pages opened from a tab, the last one on top. */
    private final Deque<Page> opened = new ArrayDeque<>();
    private Page tab;
    private Page current;
    private JComponent bar;

    private final Strip update = new Strip(ActionButton.of(ActionButton.Kind.LINK, null, "See it",
            () -> openBrowser(UpdateCheck.RELEASE_URL)));
    private final Strip message = new Strip(ActionButton.icon(LineIcon.CLOSE, 20, "Close this message",
            this::clearProblem));
    private boolean problemShown;
    private String problem = "";
    private long problemAt;
    private final Timer clock = new Timer(CLOCK_MS, e -> {
        current.refresh();
        if (problemShown) showProblem(System.currentTimeMillis());
    });

    /** What was pasted in Add layer, until it is known to have worked. */
    private String adding = "";
    private String failedToAdd = "";

    public FeatureLinkPanel(FeatureLinkController controller) {
        super(null);
        this.controller = controller;
        setBackground(Theme.GROUND);
        setPreferredSize(new Dimension(WIDTH_PX, 560));
        setMinimumSize(new Dimension(320, 240));
        add(update);
        add(message);
        layers = new LayersPage(this);
        position = new PositionPage(this);
        registerKeyboardAction(e -> {
            if (!opened.isEmpty()) back();
        }, KeyStroke.getKeyStroke("ESCAPE"), WHEN_ANCESTOR_OF_FOCUSED_COMPONENT);
        controller.setHostApprover(this::approveTokenHost);
        openLayers();
    }

    @Override
    public void addNotify() {
        super.addNotify();
        clock.start();
    }

    @Override
    public void removeNotify() {
        clock.stop();
        super.removeNotify();
    }

    @Override
    public void doLayout() {
        int w = getWidth();
        int y = TabBar.HEIGHT_PX;
        bar.setBounds(0, 0, w, y);
        if (update.isVisible()) {
            int h = update.heightFor(w);
            update.setBounds(0, y, w, h);
            y += h;
        }
        int bottom = message.isVisible() ? message.heightFor(w) : 0;
        message.setBounds(0, getHeight() - bottom, w, bottom);
        current.setBounds(0, y, w, Math.max(0, getHeight() - bottom - y));
    }

    // -------------------------------------------------------------------------
    // Pages
    // -------------------------------------------------------------------------

    FeatureLinkController controller() {
        return controller;
    }

    void openLayers() {
        openTab(layers);
    }

    void openPosition() {
        openTab(position);
    }

    private void openTab(Page page) {
        opened.clear();
        tab = page;
        tabs.select(page == layers);
        show(page);
    }

    void openAccount() {
        open(new AccountPage(this));
    }

    void openAddLayer() {
        open(new AddLayerPage(this, failedToAdd));
        adding = "";
        failedToAdd = "";
    }

    void open(Page page) {
        opened.push(page);
        show(page);
    }

    void back() {
        opened.poll();
        show(opened.isEmpty() ? tab : opened.peek());
    }

    /** {@code page} has nothing left to show, because its layer is gone. */
    void closed(Page page) {
        if (page == current) openLayers();
    }

    private void show(Page page) {
        Component focused = KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner();
        boolean hadFocus = focused != null && isAncestorOf(focused);
        if (current != null) {
            remove(current);
            remove(bar);
        }
        current = page;
        bar = page.bar() == null ? tabs : page.bar();
        // First in tab order.
        add(bar, 0);
        add(page, 1);
        page.refresh();
        revalidate();
        repaint();
        if (page.bar() != null) focusAfterOpening(page.bar().back);
        else if (hadFocus) focusAfterOpening(tabs.selected());
    }

    /** Moves the keyboard to the new page; the focus ring only shows when the keyboard opened it. */
    private static void focusAfterOpening(JComponent c) {
        AWTEvent event = EventQueue.getCurrentEvent();
        FocusEvent.Cause cause = event instanceof MouseEvent ? FocusEvent.Cause.MOUSE_EVENT : FocusEvent.Cause.UNKNOWN;
        SwingUtilities.invokeLater(() -> c.requestFocusInWindow(cause));
    }

    // -------------------------------------------------------------------------
    // Actions the pages share
    // -------------------------------------------------------------------------

    /** Something the person asked for. An older problem no longer matters then. */
    void run(Consumer<FeatureLinkController> action) {
        clearProblem();
        action.accept(controller);
    }

    void run(String progress, Consumer<FeatureLinkController> action) {
        clearProblem();
        showStatus(progress);
        action.accept(controller);
    }

    void download(ArcGISLayer layer) {
        run((layer.downloadEnabled ? "Updating " : "Getting ") + layer.name + "…", c -> c.downloadLayer(layer));
    }

    void adding(String text) {
        adding = text;
    }

    void copy(String text, String done) {
        if (text == null) return;
        Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(text), null);
        clearProblem();
        showStatus(done);
    }

    /** Can be called from any thread; sign-in calls it from the controller's. */
    void openBrowser(String url) {
        try {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(URI.create(url));
                return;
            }
        } catch (Exception ignored) {
            // Fall through to copying it by hand.
        }
        SwingUtilities.invokeLater(() -> Ask.openYourself(this, url));
    }

    // -------------------------------------------------------------------------
    // Questions from the controller's thread, which waits for the answer
    // -------------------------------------------------------------------------

    /**
     * Asks before the operator's ArcGIS sign-in is sent to a host other than the portal they
     * signed in to. No is the default, and the answer when the dialog can't be shown.
     */
    private boolean approveTokenHost(String host, String portalHost, String purpose) {
        AtomicBoolean ok = new AtomicBoolean(false);
        try {
            SwingUtilities.invokeAndWait(() -> ok.set(Ask.tokenHost(this, host, portalHost, purpose)));
        } catch (Exception e) {
            return false;
        }
        return ok.get();
    }

    /** {@link FeatureLinkController.LayerChooser}; null when the person cancels. */
    ArcGISLayer chooseLayer(String prompt, List<ArcGISLayer> candidates) {
        AtomicReference<ArcGISLayer> picked = new AtomicReference<>();
        try {
            SwingUtilities.invokeAndWait(() -> picked.set(Ask.layer(this, prompt, candidates)));
        } catch (Exception e) {
            return null;
        }
        return picked.get();
    }

    // -------------------------------------------------------------------------
    // Controller callbacks (background thread)
    // -------------------------------------------------------------------------

    @Override
    public void onStateChanged() {
        SwingUtilities.invokeLater(() -> {
            adding = "";
            current.refresh();
        });
    }

    @Override
    public void onStatus(String text) {
        SwingUtilities.invokeLater(() -> showStatus(text));
    }

    @Override
    public void onProblem(String text) {
        SwingUtilities.invokeLater(() -> {
            problemShown = true;
            problem = text;
            problemAt = System.currentTimeMillis();
            if (!adding.isEmpty()) failedToAdd = adding;
            showProblem(problemAt);
        });
    }

    @Override
    public void onProblemSolved(String text) {
        SwingUtilities.invokeLater(() -> {
            if (text.equals(problem)) clearProblem();
        });
    }

    /**
     * Says how old the problem is, because it stays until it is closed or the person does something
     * else. Not a clock time: TAKX runs Java in UTC, so that would not match the computer's clock.
     */
    void showProblem(long now) {
        showMessage(LayerText.problem(problem, now - problemAt), true);
    }

    /** A problem stays on screen: an automatic refresh of another layer must not hide it. */
    private void showStatus(String text) {
        if (!problemShown) showMessage(text, false);
    }

    private void clearProblem() {
        if (problemShown) showMessage("", false);
        problemShown = false;
    }

    private void showMessage(String text, boolean problem) {
        message.show(text, problem, problem);
        revalidate();
        repaint();
    }

    // -------------------------------------------------------------------------
    // New version
    // -------------------------------------------------------------------------

    /**
     * Shows a line under the top bar when a newer FeatureLink is out for this TAKX version. Without a
     * connection nothing is shown; the next start checks again.
     */
    public void checkForUpdate() {
        Thread t = new Thread(() -> {
            try {
                String newer = UpdateCheck.findNewer(FeatureLinkConstants.APP, FeatureLinkConstants.VERSION);
                if (newer != null) SwingUtilities.invokeLater(() -> showUpdate(newer));
            } catch (Exception e) {
                Log.d("UpdateCheck", "update check failed: " + e.getMessage());
            }
        }, "FeatureLink-update-check");
        t.setDaemon(true);
        t.start();
    }

    private void showUpdate(String newer) {
        update.show("FeatureLink " + newer + " is out for TAKX " + FeatureLinkConstants.APP.replace("takx", "")
                + ". You have " + FeatureLinkConstants.VERSION + ".", false, true);
        revalidate();
    }
}
