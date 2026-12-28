package com.atakmap.android.featurelink;

import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;

/** Small helpers for the panel's own controls. */
final class PanelViews {

    private PanelViews() {}

    private static final View.AccessibilityDelegate BUTTON_ROLE = new View.AccessibilityDelegate() {
        @Override
        public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(host, info);
            info.setClassName(Button.class.getName());
        }
    };

    /** Finds an FL.Button, wires its click and tells TalkBack that the row is a button. */
    static View button(View root, int id, View.OnClickListener onClick) {
        View button = root.findViewById(id);
        asButton(button);
        button.setOnClickListener(onClick);
        return button;
    }

    static void asButton(View view) {
        view.setAccessibilityDelegate(BUTTON_ROLE);
    }

    static void show(View view, boolean shown) {
        view.setVisibility(shown ? View.VISIBLE : View.GONE);
    }
}
