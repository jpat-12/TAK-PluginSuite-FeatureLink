package com.atakmap.android.featurelink;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.ImageView;
import android.widget.Switch;
import android.widget.TextView;

import androidx.annotation.NonNull;

import com.atakmap.android.featurelink.arcgis.ArcGISLayer;
import com.atakmap.android.featurelink.arcgis.LayerFilter;
import com.atakmap.android.featurelink.plugin.R;

import java.util.List;
import java.util.function.Consumer;
import java.util.function.Function;

/** Rows of the Layers page. What a layer can do besides show and hide is on its own page. */
public class LayerListAdapter extends ArrayAdapter<ArcGISLayer> {

    /**
     * False for the lists of the operator's ArcGIS account, which are not layers held here.
     *
     * <p>Section membership, not {@code lastSync}, decides this. A layer whose download FAILED is
     * still an on-device layer with {@code lastSync == 0}; keying off the timestamp stranded
     * exactly those rows while the recurrence scheduler retried them every 30 seconds.
     */
    private final boolean onDevice;
    private final Function<ArcGISLayer, LayerSymbols> symbols;
    private final Consumer<ArcGISLayer> onOpen, onToggleVisibility, onGet;

    LayerListAdapter(Context context, List<ArcGISLayer> layers, boolean onDevice,
            Function<ArcGISLayer, LayerSymbols> symbols, Consumer<ArcGISLayer> onOpen,
            Consumer<ArcGISLayer> onToggleVisibility, Consumer<ArcGISLayer> onGet) {
        super(context, 0, layers);
        this.onDevice = onDevice;
        this.symbols = symbols;
        this.onOpen = onOpen;
        this.onToggleVisibility = onToggleVisibility;
        this.onGet = onGet;
    }

    @NonNull
    @Override
    public View getView(int position, View convertView, @NonNull ViewGroup parent) {
        View row = convertView != null ? convertView
                : LayoutInflater.from(getContext()).inflate(R.layout.item_layer, parent, false);
        final ArcGISLayer layer = getItem(position);
        if (layer == null) return row;

        row.setTag(layer);
        PanelViews.asButton(row);
        row.setOnClickListener(v -> onOpen.accept(layer));
        ((TextView) row.findViewById(R.id.layer_name_text)).setText(layer.name);
        ((TextView) row.findViewById(R.id.layer_line_text)).setText(
                line(layer, onDevice, System.currentTimeMillis()));
        ((ImageView) row.findViewById(R.id.layer_symbols)).setImageDrawable(symbols.apply(layer));

        Switch show = row.findViewById(R.id.layer_show_switch);
        PanelViews.show(show, onDevice);
        show.setContentDescription("Show " + layer.name);
        show.setOnCheckedChangeListener(null);
        show.setChecked(layer.visible);
        show.setOnCheckedChangeListener((v, on) -> onToggleVisibility.accept(layer));

        View get = row.findViewById(R.id.layer_get_btn);
        PanelViews.show(get, !onDevice && layer.cantShow.isEmpty());
        get.setContentDescription("Get " + layer.name);
        get.setOnClickListener(v -> onGet.accept(layer));
        return row;
    }

    /** Writes the "updated 1 min ago" of on-device rows again as time passes. */
    static void refreshLines(ViewGroup list) {
        long now = System.currentTimeMillis();
        for (int i = 0; i < list.getChildCount(); i++) {
            View row = list.getChildAt(i);
            ((TextView) row.findViewById(R.id.layer_line_text)).setText(
                    line((ArcGISLayer) row.getTag(), true, now));
        }
    }

    /** What is known about a layer, such as "Private, 9 on map, 2 min ago". */
    static String line(ArcGISLayer layer, boolean onDevice, long now) {
        if (!onDevice) {
            if (!layer.cantShow.isEmpty()) return "Can't be shown";
            // 0 is also what a layer has before it was counted.
            return layer.featureCount > 0
                    ? ArcGISLayer.countText(layer.featureCount, "feature") + ", not on this device"
                    : "Not on this device";
        }
        StringBuilder text = new StringBuilder();
        if ("private".equals(layer.type)) text.append("private, ");
        boolean brief = text.length() > 0;    // no room for "updated" too
        if (layer.onMapCount < 0) {
            text.append(layer.problem.isEmpty() ? "not on the map yet"
                    : "not on the map, update failed");
        } else {
            if (!layer.visible) text.append("hidden");
            else text.append(String.format(java.util.Locale.ROOT, "%,d on map",
                    layer.onMapCount - layer.hiddenCount));
            if (LayerFilter.isActive(layer.where)) {
                text.append(", filtered");
                brief = true;
            }
            if (!layer.problem.isEmpty()) text.append(", update failed");
            else text.append(brief ? ", " : ", updated ").append(ArcGISLayer.agoText(layer.lastSync, now));
        }
        text.setCharAt(0, Character.toUpperCase(text.charAt(0)));
        return text.toString();
    }
}
