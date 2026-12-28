package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkController;

import javax.swing.BorderFactory;

/** The My position tab: pick a team the first time, then what is being sent and to whom. */
final class PositionPage extends Page {

    private static final int[] USUAL = {5, 10, 30, 60, 120, 300, 900, 3600};

    private final TextBlock title = TextBlock.heading("");
    private final Switch sending;
    private final TextBlock last = TextBlock.wrapping(Theme.Weight.REGULAR, 15, Theme.QUIET, "");
    private final Dropdown every;
    private SettingRow top;
    private Boolean hasTeam;

    PositionPage(FeatureLinkPanel panel) {
        super(panel, null);
        sending = new Switch("Send my position", on -> panel.run(c -> c.setPliAutoSend(on)));
        every = Intervals.dropdown(panel, "Send every", USUAL, 5, 3600, controller::getPliIntervalSeconds,
                s -> panel.run(c -> c.setPliIntervalSeconds(s)));
    }

    @Override
    void refresh() {
        String url = controller.getPliLayerUrl();
        boolean team = url != null && !url.isEmpty();
        if (hasTeam == null || hasTeam != team) {
            hasTeam = team;
            body.removeAll();
            if (team) buildSending();
            else buildFirstTime();
        }
        if (team) {
            boolean on = controller.isPliAutoSend();
            String interval = LayerText.interval(controller.getPliIntervalSeconds());
            title.setText((on ? "Sending to " : "Not sending to ") + LayerText.team(url));
            top.note().setText(on ? "Every " + interval : "Turn it on to send every " + interval);
            sending.setSelected(on);
            every.setValue(interval);
            last.setText(controller.getLastPliStatus());
            last.setColor(controller.isLastPliFailed() ? Theme.DANGER : Theme.QUIET);
        }
        body.revalidate();
        body.repaint();
    }

    private void buildFirstTime() {
        Column text = new Column(4);
        text.add(TextBlock.heading("Share your position with a team"));
        text.add(TextBlock.quiet("Your team sees you on their ArcGIS layer."));
        Column buttons = new Column(10);
        buttons.add(new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.LINK, "Paste the team's link",
                () -> panel.open(new TeamPage(panel))).big()));
        buttons.add(new ButtonRow(48, ActionButton.of(ActionButton.Kind.RAISED, LineIcon.PLUS, "Start a new team",
                () -> panel.open(new NewTeamPage(panel)))));
        body.add(group(14, text, buttons));
    }

    private void buildSending() {
        top = new SettingRow(title, "", sending, false);
        body.add(top);
        Column status = group(0, last);
        status.setBorder(BorderFactory.createEmptyBorder(0, Theme.EDGE, 12, Theme.EDGE));
        body.add(status);
        body.add(new SettingRow("Send every", null, every));
        body.add(new SettingRow("Send it once now", null, ActionButton.of(ActionButton.Kind.RAISED, null, "Send now",
                () -> panel.run(FeatureLinkController::sendPliNow))));
        body.add(new SettingRow("Invite someone", null, ActionButton.of(ActionButton.Kind.RAISED, LineIcon.QR,
                "Show code", this::invite)));
        body.add(new SettingRow("Team", null, ActionButton.of(ActionButton.Kind.RAISED, null, "Switch",
                () -> panel.open(new TeamPage(panel)))));
        body.add(new SettingRow("Finished for today?", null, ActionButton.of(ActionButton.Kind.RAISED, null,
                "Keep or delete position", () -> Ask.keepOrDelete(panel,
                        () -> panel.run(FeatureLinkController::stopAndKeepPosition),
                        () -> panel.run(FeatureLinkController::stopAndDeletePosition)))));
        body.add(new SettingRow("Send a point to the team", "Select it on the map first. It is sent once.",
                ActionButton.of(ActionButton.Kind.RAISED, null, "Send point",
                        () -> panel.run(FeatureLinkController::sendSelectedItemToLayer))));
    }

    private void invite() {
        try {
            String url = controller.getPliLayerUrl();
            String payload = controller.buildPliQrPayload();
            panel.open(new CodePage(panel, "Invite to " + LayerText.team(url), payload,
                    "In ATAK, open FeatureLink and scan this code to join. On a computer, paste the invite or the link.",
                    ActionButton.of(ActionButton.Kind.RAISED, LineIcon.COPY, "Copy invite",
                            () -> panel.copy(payload, "Invite copied")),
                    ActionButton.of(ActionButton.Kind.RAISED, LineIcon.LINK, "Copy link",
                            () -> panel.copy(url, "Link copied"))));
        } catch (Exception ex) {
            panel.onProblem("Could not make a code: " + ex.getMessage());
        }
    }
}
