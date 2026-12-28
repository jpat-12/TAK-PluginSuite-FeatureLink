package com.atakmap.android.featurelink;

import android.app.Dialog;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.drawable.ColorDrawable;
import android.util.DisplayMetrics;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.CheckBox;
import android.widget.CheckedTextView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.atakmap.android.featurelink.plugin.R;

import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;

/**
 * A question or message in the panel's look. The window belongs to ATAK's activity, because a
 * plugin's context can't open one; everything in it comes from the plugin's own resources.
 */
final class PanelDialog {

    private static final int MAX_WIDTH_DP = 440;
    private static final int MIN_CODE_DP = 120;

    private final Dialog dialog;
    private final LayoutInflater inflater;
    private final View root;
    private final FrameLayout body;
    private final LinearLayout buttons;
    private ImageView code;

    PanelDialog(Context atakContext, Context pluginContext) {
        dialog = new Dialog(atakContext);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        inflater = LayoutInflater.from(pluginContext);
        root = inflater.inflate(R.layout.dialog_panel, null);
        body = root.findViewById(R.id.dialog_body);
        buttons = root.findViewById(R.id.dialog_buttons);
        message(null);
        PanelViews.show(body, false);
    }

    PanelDialog title(String text) {
        ((TextView) root.findViewById(R.id.dialog_title)).setText(text);
        return this;
    }

    PanelDialog message(String text) {
        TextView view = root.findViewById(R.id.dialog_message);
        view.setText(text);
        PanelViews.show(view, text != null);
        return this;
    }

    PanelDialog view(View content) {
        body.addView(content);
        PanelViews.show(body, true);
        return this;
    }

    /** A list to pick one from. {@code selected} is the current one, or -1. */
    PanelDialog choices(String[] labels, int selected, IntConsumer onPick) {
        LinearLayout list = verticalList();
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            CheckedTextView item = (CheckedTextView)
                    inflater.inflate(R.layout.dialog_choice, list, false);
            item.setText(labels[i]);
            item.setChecked(i == selected);
            if (i == selected) item.setTextColor(item.getResources().getColor(R.color.fl_link, null));
            item.setOnClickListener(v -> {
                dialog.dismiss();
                onPick.accept(index);
            });
            list.addView(item);
        }
        return view(list);
    }

    /** A list to tick several in. {@code ticked} is read and kept up to date. */
    PanelDialog checks(String[] labels, boolean[] ticked) {
        LinearLayout list = verticalList();
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            CheckBox item = (CheckBox) inflater.inflate(R.layout.dialog_check, list, false);
            item.setText(labels[i]);
            item.setChecked(ticked[i]);
            item.setOnCheckedChangeListener((v, on) -> ticked[index] = on);
            list.addView(item);
        }
        return view(list);
    }

    /**
     * A code for another device to scan. It is drawn as large as fits without scrolling: half a
     * code can't be scanned, and a phone on its side has little height.
     */
    PanelDialog code(Bitmap bitmap, String description) {
        code = new ImageView(inflater.getContext());
        code.setImageBitmap(bitmap);
        code.setAdjustViewBounds(true);
        code.setContentDescription(description);
        body.addView(code, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        return this;
    }

    /** Adds a text field and returns it. */
    EditText input(String text, String hint) {
        EditText edit = (EditText) inflater.inflate(R.layout.dialog_input, body, false);
        edit.setText(text);
        edit.setHint(hint);
        edit.setSelection(edit.length());
        view(edit);
        return edit;
    }

    PanelDialog button(String text, Runnable onClick) {
        return button(R.layout.dialog_button, text, always(onClick));
    }

    PanelDialog mainButton(String text, Runnable onClick) {
        return button(R.layout.dialog_button_main, text, always(onClick));
    }

    /** As {@link #mainButton}, but the dialog stays open when {@code onClick} returns false. */
    PanelDialog mainButtonIf(String text, BooleanSupplier onClick) {
        return button(R.layout.dialog_button_main, text, onClick);
    }

    /** The operator has to press one of the buttons: Back and a tap outside do nothing. */
    PanelDialog mustAnswer() {
        dialog.setCancelable(false);
        return this;
    }

    void show() {
        PanelViews.show(buttons, buttons.getChildCount() > 0);
        dialog.setContentView(root);
        Window window = dialog.getWindow();
        if (window != null) {
            // The root draws its own rounded background.
            window.setBackgroundDrawable(new ColorDrawable(0));
            DisplayMetrics metrics = dialog.getContext().getResources().getDisplayMetrics();
            int width = Math.min(Math.round(MAX_WIDTH_DP * metrics.density),
                    Math.round(metrics.widthPixels * 0.94f));
            if (code != null) fitCode(width, Math.round(metrics.heightPixels * 0.88f));
            window.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dialog.show();
    }

    private void fitCode(int width, int height) {
        // The body is still hidden here, so this measures everything but the code.
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int gap = ((ViewGroup.MarginLayoutParams) body.getLayoutParams()).topMargin;
        float density = root.getResources().getDisplayMetrics().density;
        code.setMaxHeight(Math.max(height - root.getMeasuredHeight() - gap,
                Math.round(MIN_CODE_DP * density)));
        PanelViews.show(body, true);
    }

    private static BooleanSupplier always(Runnable onClick) {
        return () -> {
            if (onClick != null) onClick.run();
            return true;
        };
    }

    private PanelDialog button(int layout, String text, BooleanSupplier onClick) {
        View button = inflater.inflate(layout, buttons, false);
        ((TextView) ((ViewGroup) button).getChildAt(0)).setText(text);
        if (buttons.getChildCount() > 0) {
            ((LinearLayout.LayoutParams) button.getLayoutParams()).setMarginStart(
                    button.getResources().getDimensionPixelSize(R.dimen.fl_gap));
        }
        buttons.addView(button);
        PanelViews.button(button, R.id.dialog_button, v -> {
            if (onClick.getAsBoolean()) dialog.dismiss();
        });
        return this;
    }

    private LinearLayout verticalList() {
        LinearLayout list = new LinearLayout(inflater.getContext());
        list.setOrientation(LinearLayout.VERTICAL);
        return list;
    }
}
