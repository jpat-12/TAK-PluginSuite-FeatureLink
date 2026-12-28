package com.atakmap.android.featurelink;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class LayerDrawingTest {

    private static final String UNITS = "https://gis.example.org/units/0";

    /** A map item with what ATAK keeps about it. */
    private static final class Item {
        final String uid;
        final boolean ownIcon;
        boolean visible = true;

        Item(String uid, boolean ownIcon) {
            this.uid = uid;
            this.ownIcon = ownIcon;
        }
    }

    /** ATAK's map: a category that is off hides an item as it is added, unless it has its own icon. */
    private static final class AtakMap implements LayerDrawing.Surface<Item> {
        final List<Item> items = new ArrayList<>();
        boolean categoryOn = true;

        @Override public void add(Item item) {
            items.add(item);
            if (!categoryOn && !item.ownIcon) item.visible = false;
        }

        @Override public void remove(Item item) { items.remove(item); }
        @Override public String uid(Item item) { return item.uid; }
        @Override public boolean isShown(Item item) { return item.visible; }
        @Override public void setShown(Item item, boolean shown) { item.visible = shown; }

        /** What someone does with the category's switch in Overlay Manager. */
        void switchCategory(boolean on) {
            categoryOn = on;
            for (Item item : items) if (!item.ownIcon) item.visible = on;
        }

        int showing() {
            int count = 0;
            for (Item item : items) if (item.visible) count++;
            return count;
        }
    }

    private final AtakMap map = new AtakMap();
    private final LayerDrawing<Item> drawing = new LayerDrawing<>(map);

    /** What a download hands over: new items each time, with the same ids. */
    private static List<List<Item>> download(int count, boolean ownIcons) {
        List<List<Item>> features = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            features.add(Collections.singletonList(new Item("FL-" + i, ownIcons)));
        }
        return features;
    }

    @Test
    public void pointsStayThroughEveryRefreshWhenTheirCategoryIsOff() {
        map.categoryOn = false;
        for (int refresh = 1; refresh <= 5; refresh++) {
            drawing.replace(UNITS, true, download(1288, false));
            assertEquals("on the map, refresh " + refresh, 1288, map.items.size());
            assertEquals("showing, refresh " + refresh, 1288, map.showing());
            assertEquals("counted, refresh " + refresh, 1288, drawing.shownCount(UNITS));
        }
    }

    @Test
    public void pointsWithTheirOwnIconStayToo() {
        map.categoryOn = false;
        for (int refresh = 0; refresh < 3; refresh++) drawing.replace(UNITS, true, download(9, true));
        assertEquals(9, map.showing());
    }

    @Test
    public void aLayerThatIsOffStaysOffUntilItIsSwitchedOn() {
        drawing.replace(UNITS, false, download(4, false));
        drawing.replace(UNITS, false, download(5, false));
        assertEquals(0, map.showing());
        assertEquals(0, drawing.shownCount(UNITS));

        drawing.replace(UNITS, true, download(5, false));
        assertEquals("nobody hid single points, the layer was off", 5, map.showing());

        drawing.setShown(UNITS, false);
        assertEquals(0, map.showing());
        drawing.setShown(UNITS, true);
        assertEquals(5, map.showing());
    }

    @Test
    public void whatSomeoneHidStaysHiddenAndIsNotCounted() {
        drawing.replace(UNITS, true, download(5, false));
        map.items.get(2).visible = false;
        drawing.replace(UNITS, true, download(6, false));
        assertEquals("the new point shows, the hidden one doesn't", 5, map.showing());
        assertEquals(5, drawing.shownCount(UNITS));

        map.switchCategory(false);
        assertEquals("the count follows the map", 0, drawing.shownCount(UNITS));
        drawing.replace(UNITS, true, download(8, false));
        assertEquals("all hidden, so new points are too", 0, map.showing());

        drawing.setShown(UNITS, true);
        drawing.replace(UNITS, true, download(8, false));
        assertEquals("the layer's own switch brings them back for good", 8, map.showing());
    }

    @Test
    public void aFeatureWithSeveralPartsCountsOnce() {
        drawing.replace(UNITS, true, Arrays.asList(
                Arrays.asList(new Item("FL-1-p0", false), new Item("FL-1-p1", false)),
                Collections.singletonList(new Item("FL-2", false))));
        assertEquals(3, map.items.size());
        assertEquals(2, drawing.shownCount(UNITS));
    }

    @Test
    public void refreshingOneLayerLeavesTheOthersAlone() {
        String shelters = "https://gis.example.org/shelters/0";
        drawing.replace(UNITS, true, download(3, false));
        drawing.replace(shelters, true, download(2, true));
        drawing.replace(UNITS, true, download(4, false));
        assertEquals(6, map.items.size());
        drawing.replace(UNITS, true, Collections.<List<Item>>emptyList());
        assertEquals(2, map.items.size());
        assertEquals(0, drawing.shownCount(UNITS));
        drawing.remove(shelters);
        assertEquals(0, map.items.size());
        assertEquals(0, drawing.urls().size());
    }
}
