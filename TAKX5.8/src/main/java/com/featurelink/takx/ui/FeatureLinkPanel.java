package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkConstants;
import com.featurelink.takx.FeatureLinkController;
import com.featurelink.takx.UpdateCheck;
import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.config.QrHelper;
import com.featurelink.takx.util.Log;

import javax.swing.BorderFactory;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.ImageIcon;
import javax.swing.JButton;
import javax.swing.JCheckBox;
import javax.swing.JComponent;
import javax.swing.JFileChooser;
import javax.swing.JLabel;
import javax.swing.JMenuItem;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JPopupMenu;
import javax.swing.JScrollPane;
import javax.swing.JSpinner;
import javax.swing.JTabbedPane;
import javax.swing.JTextArea;
import javax.swing.JTextField;
import javax.swing.Scrollable;
import javax.swing.SpinnerNumberModel;
import javax.swing.SwingConstants;
import javax.swing.SwingUtilities;
import javax.swing.filechooser.FileNameExtensionFilter;
import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.Desktop;
import java.awt.Dimension;
import java.awt.FlowLayout;
import java.awt.Font;
import java.awt.GridBagConstraints;
import java.awt.GridBagLayout;
import java.awt.Image;
import java.awt.Insets;
import java.awt.Rectangle;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.awt.image.BufferedImage;
import java.io.File;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The FeatureLink panel docked in TAKX. Same structure as the ATAK and WinTAK plugins: a
 * header with the account button, then Home / Layers / PLI tabs, with Account and Add Layer
 * opened as dialogs. Uses the TAKX look and feel's own colors (light or dark theme) and only
 * borrows FeatureLink's accent color.
 */
public final class FeatureLinkPanel extends JPanel implements FeatureLinkController.Listener {

    private static final Color ACCENT = new Color(0x00, 0x99, 0xCC);
    private static final Color OK = new Color(0x4C, 0xAF, 0x50);

    private final FeatureLinkController controller;

    private final JLabel accountLabel = new JLabel();
    private final JLabel statusLabel = new JLabel(" ");
    private final JLabel totalLabel = new JLabel();
    private final JPanel statsList = verticalPanel();
    private final JPanel myLayersList = verticalPanel();
    private final JPanel publicLayersList = verticalPanel();
    private final JTextField pliUrlField = new JTextField();
    private final JCheckBox pliAutoSend = new JCheckBox("Auto-send my position");
    private final JSpinner pliInterval = new JSpinner(new SpinnerNumberModel(30, 5, 3600, 5));
    private final JLabel pliStatus = new JLabel(" ");

    private final JButton updateLink = accentButton("");
    private String updateUrl;

    private String lastLayerSignature = "";
    private boolean updatingPli;

    public FeatureLinkPanel(FeatureLinkController controller) {
        super(new BorderLayout());
        this.controller = controller;
        setPreferredSize(new Dimension(380, 560));
        updateLink.setVisible(false);
        updateLink.addActionListener(e -> openBrowser(updateUrl));
        JPanel top = new JPanel(new BorderLayout());
        top.add(buildHeader(), BorderLayout.NORTH);
        top.add(updateLink, BorderLayout.SOUTH);
        add(top, BorderLayout.NORTH);

        JTabbedPane tabs = new JTabbedPane();
        tabs.addTab("Home", buildHomeTab());
        tabs.addTab("Layers", buildLayersTab());
        tabs.addTab("PLI", buildPliTab());
        add(tabs, BorderLayout.CENTER);

        statusLabel.setBorder(BorderFactory.createEmptyBorder(4, 8, 4, 8));
        statusLabel.setFont(statusLabel.getFont().deriveFont(Font.PLAIN, statusLabel.getFont().getSize2D() - 1f));
        add(statusLabel, BorderLayout.SOUTH);

        controller.setHostApprover(this::approveTokenHost);
        refresh();
    }

    /**
     * Asks before the operator's ArcGIS sign-in is sent to a host other than the portal they
     * signed in to. Called from the controller's background thread; No is the default.
     */
    private boolean approveTokenHost(String host, String portalHost, String purpose) {
        java.util.concurrent.atomic.AtomicBoolean ok = new java.util.concurrent.atomic.AtomicBoolean(false);
        String msg = "\"" + purpose + "\" is hosted on:\n    " + host + "\n\n"
                + "That is not the ArcGIS portal you signed in to (" + portalHost + ").\n\n"
                + "Allowing this sends your ArcGIS sign-in token to " + host + " with every request\n"
                + "for this and any other layer on that host. Only allow it if you trust " + host + ".\n\n"
                + "Send your ArcGIS sign-in to " + host + "?";
        try {
            SwingUtilities.invokeAndWait(() -> {
                Object[] options = {"Send sign-in", "Don't send"};
                int choice = JOptionPane.showOptionDialog(this, msg, "Send ArcGIS sign-in to another host?",
                        JOptionPane.DEFAULT_OPTION, JOptionPane.WARNING_MESSAGE, null, options, options[1]);
                ok.set(choice == 0);
            });
        } catch (Exception e) {
            return false;
        }
        return ok.get();
    }

    // -------------------------------------------------------------------------
    // Controller callbacks (background thread) → EDT
    // -------------------------------------------------------------------------

    @Override
    public void onStateChanged() {
        SwingUtilities.invokeLater(this::refresh);
    }

    @Override
    public void onStatus(String message) {
        SwingUtilities.invokeLater(() -> {
            statusLabel.setText(message);
            statusLabel.setToolTipText(message);
        });
    }

    /**
     * Shows a line under the header when a newer FeatureLink is out for this TAKX version. Without a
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
        updateUrl = UpdateCheck.releaseUrl(FeatureLinkConstants.APP, newer);
        updateLink.setText("<html>FeatureLink " + newer + " is out for TAKX "
                + FeatureLinkConstants.APP.replace("takx", "") + ". You have " + FeatureLinkConstants.VERSION
                + ".<br>Click to see it.</html>");
        updateLink.setVisible(true);
    }

    private void refresh() {
        accountLabel.setText(controller.isAuthenticated()
                ? "Signed in as " + controller.getUsername() : "Not signed in");

        List<ArcGISLayer> layers = controller.layersSnapshot();
        totalLabel.setText(String.format("%,d features across %d layer(s)", controller.totalFeatureCount(), layers.size()));

        String signature = signature(layers);
        if (!signature.equals(lastLayerSignature)) {
            lastLayerSignature = signature;
            rebuildLayerLists(layers);
        }

        updatingPli = true;
        try {
            String url = controller.getPliLayerUrl();
            if (!pliUrlField.hasFocus()) pliUrlField.setText(url == null ? "" : url);
            pliAutoSend.setSelected(controller.isPliAutoSend());
            pliInterval.setValue(controller.getPliIntervalSeconds());
            pliStatus.setText(controller.getLastPliStatus());
        } finally {
            updatingPli = false;
        }
    }

    // -------------------------------------------------------------------------
    // Header
    // -------------------------------------------------------------------------

    private JComponent buildHeader() {
        JPanel header = new JPanel(new BorderLayout(8, 0));
        header.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));
        JLabel title = new JLabel("FeatureLink", icon("/featurelink.png", 24), SwingConstants.LEFT);
        title.setFont(title.getFont().deriveFont(Font.BOLD, title.getFont().getSize2D() + 3f));
        header.add(title, BorderLayout.WEST);

        JButton account = new JButton(icon("/icons/Account.png", 20));
        account.setToolTipText("ArcGIS account");
        account.addActionListener(e -> showAccountDialog());
        header.add(account, BorderLayout.EAST);

        accountLabel.setHorizontalAlignment(SwingConstants.RIGHT);
        header.add(accountLabel, BorderLayout.CENTER);
        return header;
    }

    private void showAccountDialog() {
        JTextField portal = new JTextField(controller.getPortalUrl(), 28);
        JTextField clientId = new JTextField(controller.getClientId(), 28);
        JPanel form = new JPanel(new GridBagLayout());
        addRow(form, 0, "Portal URL", portal);
        addRow(form, 1, "OAuth client ID", clientId);
        JLabel hint = new JLabel("<html><body style='width:280px'>Sign-in opens your browser. The ArcGIS app "
                + "for this client ID must allow the redirect URIs http://localhost:51000/callback/ "
                + "through :51050 (the same ones the WinTAK plugin uses).</body></html>");
        hint.setFont(hint.getFont().deriveFont(hint.getFont().getSize2D() - 1f));
        GridBagConstraints c = gbc(0, 2);
        c.gridwidth = 2;
        form.add(hint, c);

        if (controller.isAuthenticated()) {
            JLabel who = new JLabel("Signed in as " + controller.getUsername());
            c = gbc(0, 3);
            c.gridwidth = 2;
            form.add(who, c);
            Object[] options = {"Sign out", "Refresh my layers", "Close"};
            int choice = JOptionPane.showOptionDialog(this, form, "ArcGIS account", JOptionPane.DEFAULT_OPTION,
                    JOptionPane.PLAIN_MESSAGE, null, options, options[2]);
            if (choice == 0) controller.signOut();
            else if (choice == 1) controller.refreshMyLayers();
            return;
        }

        Object[] options = {"Sign in with ArcGIS", "Cancel"};
        int choice = JOptionPane.showOptionDialog(this, form, "ArcGIS account", JOptionPane.DEFAULT_OPTION,
                JOptionPane.PLAIN_MESSAGE, null, options, options[0]);
        if (choice != 0) return;
        controller.signIn(portal.getText(), clientId.getText(), this::openBrowser);
    }

    /** Called from the background thread with the ArcGIS authorize URL. */
    private void openBrowser(String url) {
        try {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(URI.create(url));
                return;
            }
        } catch (Exception ignored) {
            // fall through to manual copy
        }
        SwingUtilities.invokeLater(() -> {
            JTextArea text = new JTextArea(url, 4, 40);
            text.setLineWrap(true);
            text.setEditable(false);
            JOptionPane.showMessageDialog(this, new JScrollPane(text),
                    "Open this link in a browser to sign in", JOptionPane.INFORMATION_MESSAGE);
        });
    }

    // -------------------------------------------------------------------------
    // Home
    // -------------------------------------------------------------------------

    private JComponent buildHomeTab() {
        JPanel p = new JPanel(new BorderLayout(0, 8));
        p.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));
        JPanel top = verticalPanel();
        JLabel heading = new JLabel("Feature Statistics");
        heading.setFont(heading.getFont().deriveFont(Font.BOLD));
        top.add(heading);
        totalLabel.setFont(totalLabel.getFont().deriveFont(Font.BOLD, totalLabel.getFont().getSize2D() + 4f));
        totalLabel.setForeground(ACCENT);
        top.add(totalLabel);
        p.add(top, BorderLayout.NORTH);
        JPanel holder = new WidthTrackingPanel();
        holder.add(statsList, BorderLayout.NORTH);
        p.add(scroll(holder), BorderLayout.CENTER);
        JButton refresh = new JButton("Refresh");
        refresh.addActionListener(e -> controller.refreshMyLayers());
        p.add(flow(refresh), BorderLayout.SOUTH);
        return p;
    }

    // -------------------------------------------------------------------------
    // Layers
    // -------------------------------------------------------------------------

    private JComponent buildLayersTab() {
        JPanel p = new JPanel(new BorderLayout());
        JButton add = accentButton("+ Add Layer");
        add.addActionListener(e -> showAddLayerDialog());
        JButton refresh = new JButton("Refresh My Layers");
        refresh.addActionListener(e -> controller.refreshMyLayers());
        p.add(flow(add, refresh), BorderLayout.NORTH);

        JPanel lists = verticalPanel();
        lists.setBorder(BorderFactory.createEmptyBorder(0, 8, 8, 8));
        lists.add(sectionLabel("My ArcGIS Layers"));
        lists.add(myLayersList);
        lists.add(Box.createVerticalStrut(10));
        lists.add(sectionLabel("Public & Shared Layers"));
        lists.add(publicLayersList);
        JPanel holder = new WidthTrackingPanel();
        holder.add(lists, BorderLayout.NORTH);
        p.add(scroll(holder), BorderLayout.CENTER);
        return p;
    }

    private void rebuildLayerLists(List<ArcGISLayer> layers) {
        myLayersList.removeAll();
        publicLayersList.removeAll();
        statsList.removeAll();
        for (ArcGISLayer layer : layers) {
            ("private".equals(layer.type) ? myLayersList : publicLayersList).add(layerRow(layer));
            statsList.add(statsRow(layer));
        }
        if (myLayersList.getComponentCount() == 0) {
            myLayersList.add(hint(controller.isAuthenticated()
                    ? "No hosted feature layers found in your account." : "Sign in (top right) to list your layers."));
        }
        if (publicLayersList.getComponentCount() == 0) {
            publicLayersList.add(hint("Add a layer by URL, QR/config JSON or a .featurelinkshare file."));
        }
        for (JPanel list : new JPanel[]{myLayersList, publicLayersList, statsList}) {
            list.revalidate();
            list.repaint();
        }
    }

    private JComponent layerRow(ArcGISLayer layer) {
        JPanel row = new JPanel(new GridBagLayout());
        row.setBorder(BorderFactory.createCompoundBorder(
                BorderFactory.createMatteBorder(0, 0, 1, 0, new Color(128, 128, 128, 60)),
                BorderFactory.createEmptyBorder(4, 0, 4, 0)));

        JButton eye = iconButton(layer.visible ? "/icons/ic_eye_open.png" : "/icons/ic_eye_closed.png",
                layer.visible ? "Hide on map" : "Show on map");
        eye.addActionListener(e -> controller.setLayerVisible(layer, !layer.visible));
        GridBagConstraints c = gbc(0, 0);
        c.gridheight = 2;
        row.add(eye, c);

        JLabel name = new JLabel(layer.name);
        name.setFont(name.getFont().deriveFont(Font.BOLD));
        name.setToolTipText(layer.url);
        c = gbc(1, 0);
        c.weightx = 1;
        c.fill = GridBagConstraints.HORIZONTAL;
        row.add(name, c);

        String info = (layer.downloadEnabled ? onMapText(layer) : layer.featureCount + " features")
                + (layer.displayConfigJson != null ? " · styled" : "")
                + (layer.lastSync > 0 ? " · " + DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(layer.lastSync)) : "");
        JLabel detail = new JLabel(info);
        detail.setForeground(layer.downloadEnabled ? OK : detail.getForeground());
        detail.setFont(detail.getFont().deriveFont(detail.getFont().getSize2D() - 1f));
        c = gbc(1, 1);
        c.fill = GridBagConstraints.HORIZONTAL;
        row.add(detail, c);

        int seconds = (int) Math.min(Integer.MAX_VALUE, layer.recurrenceMillis() / 1000);
        JSpinner refresh = new JSpinner(new SpinnerNumberModel(seconds, 0, 86_400, 30));
        refresh.setToolTipText("Auto-refresh every N seconds (0 = off)");
        refresh.addChangeListener(e -> controller.setRecurrenceSeconds(layer, (Integer) refresh.getValue()));
        refresh.setPreferredSize(new Dimension(70, refresh.getPreferredSize().height));
        c = gbc(2, 0);
        c.gridheight = 2;
        row.add(refresh, c);

        JButton sync = new JButton(layer.lastSync > 0 ? "↻" : "⬇");
        sync.setToolTipText(layer.lastSync > 0 ? "Refresh now" : "Download to map");
        sync.addActionListener(e -> controller.downloadLayer(layer));
        c = gbc(3, 0);
        c.gridheight = 2;
        row.add(sync, c);

        JButton more = new JButton("⋯");
        more.setToolTipText("More");
        more.addActionListener(e -> layerMenu(layer).show(more, 0, more.getHeight()));
        c = gbc(4, 0);
        c.gridheight = 2;
        row.add(more, c);
        return row;
    }

    private JPopupMenu layerMenu(ArcGISLayer layer) {
        JPopupMenu menu = new JPopupMenu();
        menu.add(item("Share: save .featurelinkshare file…", () -> saveShareFile(layer)));
        menu.add(item("Share: copy config JSON", () -> copy(controller.buildShareJson(layer), "Config JSON copied")));
        menu.add(item("Share: show QR code", () -> {
            try {
                showQr("Layer QR — " + layer.name, controller.buildLayerQrPayload(layer));
            } catch (Exception ex) {
                onStatus("Could not build QR: " + ex.getMessage());
            }
        }));
        menu.add(item("Copy layer URL", () -> copy(layer.url, "Layer URL copied")));
        menu.addSeparator();
        menu.add(item("Take off map", () -> controller.clearLayerFromMap(layer)));
        menu.add(item("Remove layer from this device", () -> {
            String msg = "private".equals(layer.type)
                    ? "Remove \"" + layer.name + "\" here? It stays in your ArcGIS account; this only hides it on this device."
                    : "Remove \"" + layer.name + "\" and its markers?";
            if (JOptionPane.showConfirmDialog(this, msg, "Remove layer?", JOptionPane.YES_NO_OPTION)
                    == JOptionPane.YES_OPTION) {
                controller.removeLayer(layer);
            }
        }));
        if ("private".equals(layer.type)) {
            menu.add(item("Show removed ArcGIS layers again", controller::restoreRemovedLayers));
        }
        return menu;
    }

    private JComponent statsRow(ArcGISLayer layer) {
        JPanel row = new JPanel(new BorderLayout(8, 0));
        row.setBorder(BorderFactory.createEmptyBorder(3, 0, 3, 0));
        row.add(new JLabel(layer.name), BorderLayout.CENTER);
        row.add(new JLabel(String.format("%,d", layer.featureCount)), BorderLayout.EAST);
        return row;
    }

    private void showAddLayerDialog() {
        JTextField url = new JTextField(30);
        JTextArea json = new JTextArea(6, 30);
        json.setLineWrap(true);
        JPanel form = new JPanel(new GridBagLayout());
        GridBagConstraints c = gbc(0, 0);
        form.add(new JLabel("Feature Service URL"), c);
        c = gbc(0, 1);
        c.fill = GridBagConstraints.HORIZONTAL;
        form.add(url, c);
        c = gbc(0, 2);
        form.add(new JLabel("…or paste a FeatureLink QR/config JSON or TAK Portal link"), c);
        c = gbc(0, 3);
        c.fill = GridBagConstraints.BOTH;
        form.add(new JScrollPane(json), c);

        Object[] options = {"Add", "Open file…", "Cancel"};
        int choice = JOptionPane.showOptionDialog(this, form, "Add Layer", JOptionPane.DEFAULT_OPTION,
                JOptionPane.PLAIN_MESSAGE, null, options, options[0]);
        if (choice == 0) {
            if (!json.getText().isBlank()) controller.importConfig(json.getText(), this::chooseLayer);
            else controller.addLayerByUrl(url.getText());
        } else if (choice == 1) {
            openConfigFile();
        }
    }

    private void openConfigFile() {
        JFileChooser chooser = new JFileChooser();
        chooser.setFileFilter(new FileNameExtensionFilter("FeatureLink config (*.featurelinkshare, *.json)",
                "featurelinkshare", "json"));
        if (chooser.showOpenDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            File f = chooser.getSelectedFile();
            if (f.length() > 5_000_000) {
                onStatus("That file is too large to be a FeatureLink config");
                return;
            }
            controller.importConfig(Files.readString(f.toPath(), StandardCharsets.UTF_8), this::chooseLayer);
        } catch (Exception ex) {
            onStatus("Could not read file: " + ex.getMessage());
        }
    }

    private void saveShareFile(ArcGISLayer layer) {
        String json = controller.buildShareJson(layer);
        if (json == null) {
            onStatus("Could not build the share file");
            return;
        }
        JFileChooser chooser = new JFileChooser();
        chooser.setSelectedFile(new File(layer.name.replaceAll("[^a-zA-Z0-9 _-]", "_") + ".featurelinkshare"));
        if (chooser.showSaveDialog(this) != JFileChooser.APPROVE_OPTION) return;
        try {
            Files.writeString(chooser.getSelectedFile().toPath(), json, StandardCharsets.UTF_8);
            onStatus("Saved " + chooser.getSelectedFile().getName()
                    + ". Send it to ATAK/WinTAK users as a data package, or open it in another TAKX.");
        } catch (Exception ex) {
            onStatus("Could not save: " + ex.getMessage());
        }
    }

    /** {@link FeatureLinkController.LayerChooser}: blocks the worker thread on a dialog. */
    private ArcGISLayer chooseLayer(String prompt, List<ArcGISLayer> candidates) {
        AtomicReference<ArcGISLayer> picked = new AtomicReference<>();
        try {
            SwingUtilities.invokeAndWait(() -> {
                List<String> names = new ArrayList<>();
                for (ArcGISLayer l : candidates) names.add(l.name);
                Object choice = JOptionPane.showInputDialog(this, prompt, "FeatureLink",
                        JOptionPane.QUESTION_MESSAGE, null, names.toArray(), names.get(0));
                int i = choice == null ? -1 : names.indexOf(choice);
                if (i >= 0) picked.set(candidates.get(i));
            });
        } catch (Exception e) {
            return null;
        }
        return picked.get();
    }

    // -------------------------------------------------------------------------
    // PLI
    // -------------------------------------------------------------------------

    private JComponent buildPliTab() {
        JPanel p = verticalPanel();
        p.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));

        p.add(sectionLabel("PLI Feature Layer"));
        JButton use = new JButton("Use");
        use.addActionListener(e -> controller.setPliLayerUrl(pliUrlField.getText()));
        JPanel urlRow = new JPanel(new BorderLayout(4, 0));
        urlRow.add(pliUrlField, BorderLayout.CENTER);
        urlRow.add(use, BorderLayout.EAST);
        urlRow.setAlignmentX(Component.LEFT_ALIGNMENT);
        urlRow.setMaximumSize(new Dimension(Integer.MAX_VALUE, urlRow.getPreferredSize().height));
        p.add(urlRow);

        JButton create = new JButton("Create New PLI Layer…");
        create.addActionListener(e -> {
            String name = JOptionPane.showInputDialog(this, "Name for the new hosted layer:",
                    "FeatureLink PLI " + Objects.toString(controller.getUsername(), ""));
            if (name != null) controller.createPliLayer(name);
        });
        JButton qr = new JButton("Share PLI QR");
        qr.addActionListener(e -> {
            try {
                showQr("PLI config QR", controller.buildPliQrPayload());
            } catch (Exception ex) {
                onStatus(ex.getMessage());
            }
        });
        p.add(flow(create, qr));

        p.add(Box.createVerticalStrut(8));
        p.add(sectionLabel("Auto-send"));
        pliAutoSend.addActionListener(e -> {
            if (!updatingPli) controller.setPliAutoSend(pliAutoSend.isSelected());
        });
        pliInterval.addChangeListener(e -> {
            if (!updatingPli) controller.setPliIntervalSeconds((Integer) pliInterval.getValue());
        });
        JButton sendNow = new JButton("Send Now");
        sendNow.addActionListener(e -> controller.sendPliNow());
        p.add(flow(pliAutoSend, new JLabel("every"), pliInterval, new JLabel("s")));
        JButton finish = new JButton("Keep or Delete My Position…");
        finish.addActionListener(e -> askKeepOrDeletePosition());
        p.add(flow(sendNow, finish));
        pliStatus.setAlignmentX(Component.LEFT_ALIGNMENT);
        p.add(pliStatus);

        p.add(Box.createVerticalStrut(8));
        p.add(sectionLabel("Send Item to PLI Layer"));
        p.add(hint("Select a point on the globe, then send a one-time snapshot of it to the PLI layer "
                + "(the TAKX version of ATAK's \"Send to Feature Layer\" radial action)."));
        JButton sendSelected = accentButton("Send Selected Item");
        sendSelected.addActionListener(e -> controller.sendSelectedItemToLayer());
        p.add(flow(sendSelected));

        JPanel holder = new WidthTrackingPanel();
        holder.add(p, BorderLayout.NORTH);
        return scroll(holder);
    }

    private void askKeepOrDeletePosition() {
        Object[] options = {"Keep", "Delete", "Cancel"};
        int choice = JOptionPane.showOptionDialog(this,
                "Both stop sending your position.\n\n"
                        + "Keep: your last position stays on the layer, so incident command can still\n"
                        + "see it or use it in the after action review.\n\n"
                        + "Delete: every position this computer sent to the current layer is removed.\n"
                        + "This can't be undone.",
                "Keep or delete your position?", JOptionPane.DEFAULT_OPTION, JOptionPane.QUESTION_MESSAGE,
                null, options, options[0]);
        if (choice == 0) controller.stopAndKeepPosition();
        else if (choice == 1) controller.stopAndDeletePosition();
    }

    // -------------------------------------------------------------------------
    // Small helpers
    // -------------------------------------------------------------------------

    private void showQr(String title, String payload) {
        try {
            BufferedImage img = QrHelper.generateImage(payload, 320);
            JOptionPane.showMessageDialog(this, new JLabel(new ImageIcon(img)), title, JOptionPane.PLAIN_MESSAGE);
        } catch (Exception ex) {
            onStatus("Could not build QR: " + ex.getMessage());
        }
    }

    private void copy(String text, String done) {
        if (text == null) return;
        Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(text), null);
        onStatus(done);
    }

    private static String signature(List<ArcGISLayer> layers) {
        StringBuilder sb = new StringBuilder();
        for (ArcGISLayer l : layers) {
            sb.append(l.url).append('|').append(l.name).append('|').append(l.type).append('|')
                    .append(l.featureCount).append('|').append(l.visible).append('|').append(l.lastSync)
                    .append('|').append(l.downloadEnabled)
                    .append('|').append(l.displayConfigJson != null).append('\n');
        }
        return sb.toString();
    }

    private static JMenuItem item(String text, Runnable action) {
        JMenuItem i = new JMenuItem(text);
        i.addActionListener(e -> action.run());
        return i;
    }

    private static JPanel verticalPanel() {
        JPanel p = new JPanel();
        p.setLayout(new BoxLayout(p, BoxLayout.Y_AXIS));
        p.setAlignmentX(Component.LEFT_ALIGNMENT);
        return p;
    }

    private static JScrollPane scroll(JComponent c) {
        JScrollPane s = new JScrollPane(c);
        s.setBorder(BorderFactory.createEmptyBorder());
        s.getVerticalScrollBar().setUnitIncrement(16);
        return s;
    }

    private static JPanel flow(JComponent... components) {
        JPanel p = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 6));
        for (JComponent c : components) p.add(c);
        p.setAlignmentX(Component.LEFT_ALIGNMENT);
        p.setMaximumSize(new Dimension(Integer.MAX_VALUE, p.getPreferredSize().height));
        return p;
    }

    private static JLabel sectionLabel(String text) {
        JLabel l = new JLabel(text);
        l.setFont(l.getFont().deriveFont(Font.BOLD));
        l.setForeground(ACCENT);
        l.setBorder(BorderFactory.createEmptyBorder(6, 0, 4, 0));
        l.setAlignmentX(Component.LEFT_ALIGNMENT);
        return l;
    }

    private static JLabel hint(String text) {
        JLabel l = new JLabel("<html><body style='width:300px'>" + text + "</body></html>");
        l.setFont(l.getFont().deriveFont(Font.ITALIC));
        l.setAlignmentX(Component.LEFT_ALIGNMENT);
        return l;
    }

    private static JButton accentButton(String text) {
        JButton b = new JButton(text);
        b.setBackground(ACCENT);
        b.setForeground(Color.WHITE);
        return b;
    }

    private static JButton iconButton(String resource, String tooltip) {
        JButton b = new JButton(icon(resource, 18));
        b.setToolTipText(tooltip);
        b.setMargin(new Insets(2, 2, 2, 2));
        b.setBorderPainted(false);
        b.setContentAreaFilled(false);
        return b;
    }

    private static ImageIcon icon(String resource, int size) {
        URL url = FeatureLinkPanel.class.getResource(resource);
        if (url == null) return null;
        Image img = new ImageIcon(url).getImage().getScaledInstance(size, size, Image.SCALE_SMOOTH);
        return new ImageIcon(img);
    }

    private static void addRow(JPanel form, int row, String label, JComponent field) {
        form.add(new JLabel(label), gbc(0, row));
        GridBagConstraints c = gbc(1, row);
        c.fill = GridBagConstraints.HORIZONTAL;
        c.weightx = 1;
        form.add(field, c);
    }

    /** Scroll content that always fits the viewport width, so only vertical scrolling happens. */
    private static final class WidthTrackingPanel extends JPanel implements Scrollable {
        WidthTrackingPanel() {
            super(new BorderLayout());
        }

        @Override public Dimension getPreferredScrollableViewportSize() { return getPreferredSize(); }
        @Override public int getScrollableUnitIncrement(Rectangle r, int o, int d) { return 16; }
        @Override public int getScrollableBlockIncrement(Rectangle r, int o, int d) { return r.height; }
        @Override public boolean getScrollableTracksViewportWidth() { return true; }
        @Override public boolean getScrollableTracksViewportHeight() { return false; }
    }

    private static GridBagConstraints gbc(int x, int y) {
        GridBagConstraints c = new GridBagConstraints();
        c.gridx = x;
        c.gridy = y;
        c.insets = new Insets(2, 4, 2, 4);
        c.anchor = GridBagConstraints.WEST;
        return c;
    }

    private static String onMapText(com.featurelink.takx.arcgis.ArcGISLayer layer) {
        if (layer.onMapCount < 0 || layer.onMapCount == layer.featureCount) return layer.featureCount + " on map";
        return layer.onMapCount + " of " + layer.featureCount + " on map";
    }
}
