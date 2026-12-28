package com.featurelink.takx.ui;

import java.util.Objects;

/** Makes a team: a new layer in the person's ArcGIS account that others can send to. */
final class NewTeamPage extends Page {

    private Boolean signedIn;

    NewTeamPage(FeatureLinkPanel panel) {
        super(panel, "Start a new team");
        refresh();
    }

    @Override
    void refresh() {
        if (signedIn != null && signedIn == controller.isAuthenticated()) return;
        signedIn = controller.isAuthenticated();
        body.removeAll();
        if (signedIn) {
            Field name = Field.line("Team name",
                    "FeatureLink PLI " + Objects.toString(controller.getUsername(), ""));
            body.add(group(14,
                    TextBlock.quiet("This makes a new layer in your ArcGIS account. It can take a minute."),
                    name,
                    new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.PLUS, "Start the team", () -> {
                        panel.openPosition();
                        panel.run(c -> c.createPliLayer(name.text()));
                    }).big())));
        } else {
            body.add(group(14,
                    TextBlock.quiet("A new team is a layer in your ArcGIS account, so sign in first."),
                    new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.ACCOUNT, "Sign in",
                            panel::openAccount).big())));
        }
        body.revalidate();
        body.repaint();
    }
}
