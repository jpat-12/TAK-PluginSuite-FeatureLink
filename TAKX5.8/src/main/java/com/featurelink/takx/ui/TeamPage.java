package com.featurelink.takx.ui;

/** Joins a team, or moves to another one, with its link. */
final class TeamPage extends Page {

    private final Field text = Field.area("Team's link or invite", 110);

    TeamPage(FeatureLinkPanel panel) {
        super(panel, panel.controller().getPliLayerUrl() == null ? "Join a team" : "Switch team");
        String current = controller.getPliLayerUrl();
        text.input.setText(current == null ? "" : current);
        body.add(group(14,
                TextBlock.quiet("Paste the ArcGIS link or the invite text you got from the team."),
                text,
                new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, null, "Use this link", this::use).big())));
        body.add(new SettingRow("No team yet?", null, ActionButton.of(ActionButton.Kind.RAISED, LineIcon.PLUS,
                "Start a new team", () -> panel.open(new NewTeamPage(panel)))));
        if (current != null) {
            body.add(new SettingRow("Leave this team", "Sending stops. Your last position stays on the layer.",
                    ActionButton.of(ActionButton.Kind.DANGER, null, "Leave", () -> {
                        panel.openPosition();
                        panel.run(c -> {
                            c.setPliAutoSend(false);
                            c.setPliLayerUrl(null);
                        });
                    })));
        }
    }

    private void use() {
        String typed = text.text();
        if (typed.isEmpty()) {
            panel.onProblem("Paste the team's link first");
            text.input.requestFocusInWindow();
            return;
        }
        panel.openPosition();
        if (typed.startsWith("{")) panel.run(c -> c.importConfig(typed, panel::chooseLayer));
        else panel.run(c -> c.setPliLayerUrl(typed));
    }
}
