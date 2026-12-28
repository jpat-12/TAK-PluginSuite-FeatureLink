package com.featurelink.takx.ui;

import java.util.function.IntConsumer;
import java.util.function.IntSupplier;

/** The menu for how often something repeats: usual choices, and any number of seconds under Other. */
final class Intervals {

    private Intervals() { }

    /** @param min smallest number of seconds allowed; 0 also means off */
    static Dropdown dropdown(FeatureLinkPanel panel, String name, int[] usual, int min, int max,
            IntSupplier current, IntConsumer set) {
        return new Dropdown(name, menu -> {
            int now = current.getAsInt();
            boolean isUsual = false;
            for (int seconds : usual) {
                isUsual |= seconds == now;
                menu.add(Dropdown.choice(LayerText.interval(seconds), seconds == now, () -> set.accept(seconds)));
            }
            menu.add(Dropdown.choice("Other…", !isUsual, () -> {
                Integer seconds = Ask.seconds(panel, name, now, min, max);
                if (seconds != null) set.accept(seconds);
            }));
        });
    }
}
