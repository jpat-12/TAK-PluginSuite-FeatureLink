package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkConstants;
import com.featurelink.takx.FeatureLinkController;

import java.util.Objects;

/** The ArcGIS sign-in, and what is on this device. */
final class AccountPage extends Page {

    private final Field portal = Field.line("ArcGIS portal", "");
    private final Field clientId = Field.line("App ID (OAuth client ID)", "");
    private final TextBlock who = TextBlock.heading("");
    private final TextBlock where = TextBlock.quiet("");
    private final TextBlock totals = TextBlock.quiet("");
    private String shownPortal;
    private Boolean signedIn;

    AccountPage(FeatureLinkPanel panel) {
        super(panel, "Account and settings");
        clientId.input.setText(controller.getClientId());
        refresh();
    }

    @Override
    void refresh() {
        // A scanned or pasted config can change the portal while this page is open.
        String current = controller.getPortalUrl();
        if (!Objects.equals(current, shownPortal)) {
            shownPortal = current;
            portal.input.setText(current);
        }
        where.setText(current);
        who.setText("Signed in as " + controller.getUsername());
        totals.setText(LayerText.plural(controller.layersSnapshot().size(), "layer") + " in your list with "
                + LayerText.plural(controller.totalFeatureCount(), "feature"));
        if (signedIn == null || signedIn != controller.isAuthenticated()) {
            signedIn = controller.isAuthenticated();
            build();
        }
        body.revalidate();
        body.repaint();
    }

    private void build() {
        body.removeAll();
        if (signedIn) {
            Column name = new Column(4);
            name.add(who);
            name.add(where);
            body.add(group(14, name, new ButtonRow(48, ActionButton.of(ActionButton.Kind.RAISED, LineIcon.SIGN_OUT,
                    "Sign out", () -> panel.run(FeatureLinkController::signOut)))));
            body.add(new SettingRow("Your ArcGIS layers", "Look for new ones.", ActionButton.of(
                    ActionButton.Kind.RAISED, LineIcon.UPDATE, "Refresh list",
                    () -> panel.run(FeatureLinkController::refreshMyLayers))));
            body.add(new SettingRow("ArcGIS layers you removed", "Puts them back in the list.", ActionButton.of(
                    ActionButton.Kind.RAISED, null, "Show again",
                    () -> panel.run(FeatureLinkController::restoreRemovedLayers))));
        } else {
            Column text = new Column(4);
            text.add(TextBlock.heading("Sign in to ArcGIS"));
            text.add(TextBlock.quiet("Your own layers then show in the list. The sign-in page opens in your browser."));
            body.add(group(14, text, portal, clientId,
                    new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.EXTERNAL, "Sign in with ArcGIS",
                            () -> panel.run(c -> c.signIn(portal.text(), clientId.text(), panel::openBrowser))).big()),
                    TextBlock.quiet("If you use your own app ID, that app must allow the redirect addresses "
                            + "http://localhost:51000/callback/ through :51050, the same as for WinTAK.")));
        }
        body.add(group(4, TextBlock.wrapping(Theme.Weight.SEMIBOLD, 17, Theme.TEXT, "FeatureLink on this computer"), totals,
                TextBlock.quiet("Version " + FeatureLinkConstants.VERSION)));
    }
}
