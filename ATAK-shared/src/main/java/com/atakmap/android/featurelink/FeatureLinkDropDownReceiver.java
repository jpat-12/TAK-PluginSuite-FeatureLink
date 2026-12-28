package com.atakmap.android.featurelink;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import android.view.LayoutInflater;
import com.atakmap.android.contact.Contact;
import com.atakmap.android.contact.Contacts;
import com.atakmap.android.contact.IndividualContact;
import com.atakmap.android.dropdown.DropDown;
import com.atakmap.android.dropdown.DropDownReceiver;
import com.atakmap.android.featurelink.arcgis.ArcGISAuthManager;
import com.atakmap.android.featurelink.arcgis.ArcGISLayer;
import com.atakmap.android.featurelink.arcgis.ArcGISRestClient;
import com.atakmap.android.featurelink.arcgis.AutoIconset;
import com.atakmap.android.featurelink.arcgis.AutoSymbology;
import com.atakmap.android.featurelink.arcgis.LayerFilter;
import com.atakmap.android.featurelink.plugin.BuildConfig;
import com.atakmap.android.featurelink.plugin.R;
import com.atakmap.android.ipc.AtakBroadcast;
import com.atakmap.android.maps.MapItem;
import com.atakmap.android.maps.MapView;
import com.atakmap.android.maps.Marker;
import com.atakmap.android.maps.PointMapItem;
import com.atakmap.android.maps.Polyline;
import com.atakmap.android.missionpackage.api.MissionPackageApi;
import com.atakmap.android.missionpackage.file.MissionPackageManifest;
import android.util.Log;
import com.atakmap.coremap.maps.coords.GeoPoint;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class FeatureLinkDropDownReceiver extends DropDownReceiver
        implements DropDown.OnStateListener {

    public static final String TAG = "FeatureLinkDropDown";

    public static final String SHOW_PLUGIN    = "com.atakmap.android.featurelink.SHOW_PLUGIN";
    public static final String SEND_TO_LAYER  = "com.atakmap.android.featurelink.SEND_TO_LAYER";
    /** From ImportConfigActivity's featurelink://import deep link — carries "config" (JSON string) extra. */
    public static final String IMPORT_CONFIG  = "com.atakmap.android.featurelink.IMPORT_CONFIG";

    private static final String PREFS_NAME              = "featurelink_prefs";
    private static final String PREF_PLI_LAYER_URL      = "pli_layer_url";
    private static final String PREF_PLI_OBJECT_ID      = "pli_object_id";
    private static final String PREF_PLI_AUTO_SEND      = "pli_auto_send";
    private static final String PREF_PORTAL_URL         = "portal_url";
    private static final String PREF_LAYERS_JSON        = "layers_json";
    private static final String PREF_EXCLUDED_PRIVATE_URLS = "excluded_private_layer_urls";
    private static final String PREF_DISPLAY_CONFIGS_JSON = "display_configs_json";
    private static final String PREF_PUBLIC_LAYERS_JSON = "public_layers_json";
    private static final String PREF_SHARED_PRIVATE_LAYERS_JSON = "shared_private_layers_json";
    private static final String PREF_SHARED_WITH_ME_LAYERS_JSON = "shared_with_me_layers_json";
    private static final String PREF_SECTION_PRIVATE_EXPANDED = "section_private_expanded";

    /** Request code for the "Open a settings file" system file picker — matched against the
     * "requestCode" extra on ATAK's "com.atakmap.android.ACTIVITY_FINISHED" broadcast, which is
     * how a plugin gets an Activity result back (see prefFileResultReceiver). */
    private static final int PREF_FILE_PICK_REQUEST_CODE = 41217;

    private final Context pluginContext;
    private final ArcGISAuthManager authManager;
    private final ArcGISRestClient restClient;
    private final SharedPreferences prefs;
    /**
     * C-28 — workload-class separation. Every network operation in the plugin used to funnel
     * through one {@code newFixedThreadPool(2)}: a PLI service creation (which blocks up to 60 s
     * polling a publish job) plus a single layer download starved every other action, including
     * the recurrence scan, with no timeout and no user feedback.
     *
     * <p>{@code executor} is the <b>interactive</b> pool: short, user-initiated work whose result
     * the operator is waiting on (add a layer, download, share, scan). {@code bgExecutor} is the
     * <b>background</b> pool: sweeps and long blocking waits (feature counts, recurrence
     * re-downloads, PLI service creation) that must never occupy an interactive thread.
     */
    private final ExecutorService executor = Executors.newFixedThreadPool(4, namedThreads("fl-ui"));
    private final ExecutorService bgExecutor = Executors.newFixedThreadPool(3, namedThreads("fl-bg"));
    /**
     * Single coordinator thread for the feature-count sweep. It is deliberately its OWN
     * pool: the sweep fans its per-layer count queries out to {@link #bgExecutor} and blocks on
     * {@code invokeAll}, and a task that blocks waiting on tasks it submitted to its own pool is
     * the exact self-deadlock this remediation is removing elsewhere (C-28). Keeping the
     * coordinator off the pool it waits on makes that structurally impossible.
     */
    private final ExecutorService statsExecutor =
            Executors.newSingleThreadExecutor(namedThreads("fl-stats"));
    /** C-25 — drives the per-layer auto-refresh that previously never repeated. */
    private ScheduledExecutorService recurrenceScheduler;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ScheduledExecutorService pliScheduler;
    private BroadcastReceiver prefFileResultReceiver;

    /**
     * Set in {@link #disposeImpl()}. {@code shutdownNow()} interrupts in-flight tasks, but a task
     * that has already called {@code mainHandler.post(...)} still runs its UI lambda against
     * views belonging to a disposed drop-down. Every posted lambda checks this first
     * (Appendix A §5/§6).
     */
    private volatile boolean disposed = false;

    /** Suppresses the send switch's listener during programmatic setChecked, so navigating
     * to My position no longer tears down and rebuilds the PLI scheduler (resetting its 30 s
     * phase, so a tab-switching operator may never actually send — Appendix A §5). */
    private boolean suppressAutoSendListener = false;

    /**
     * Owner decision 4 (2026-09-27): a layer with more features than this asks before it
     * downloads. Every feature becomes its own map item, and phones slow down well before the
     * {@link ArcGISRestClient#MAX_TOTAL_FEATURES} hard cap, which stays as the backstop.
     */
    private static final long LARGE_LAYER_PROMPT_THRESHOLD = 10_000;

    /**
     * Canonical URLs of large layers already asked about this session. Only the scheduled
     * refresh consults it: an over-threshold layer is over it on every tick, so without this a
     * declined layer would re-prompt every recurrence. A "no" lives only here, so restarting ATAK
     * offers again; a "yes" is persisted on the layer instead.
     */
    private final Set<String> largeLayerAsked = Collections.synchronizedSet(new HashSet<>());

    private static java.util.concurrent.ThreadFactory namedThreads(String prefix) {
        final java.util.concurrent.atomic.AtomicInteger n =
                new java.util.concurrent.atomic.AtomicInteger();
        return r -> {
            Thread t = new Thread(r, prefix + "-" + n.incrementAndGet());
            t.setDaemon(true);
            return t;
        };
    }

    /**
     * Posts to the main thread, dropping the work if the drop-down has been disposed. Every
     * background task's UI continuation must go through this rather than mainHandler.post.
     */
    private void postToUi(Runnable r) {
        if (disposed) return;
        mainHandler.post(() -> {
            if (disposed) return;
            r.run();
        });
    }

    /** Submits to a pool, tolerating rejection after shutdown instead of throwing out of a
     * click listener (Appendix A §12.7 — a rejected submit left the Add button disabled
     * forever). */
    private boolean submit(ExecutorService pool, Runnable r) {
        if (disposed) return false;
        try {
            pool.submit(r);
            return true;
        } catch (java.util.concurrent.RejectedExecutionException e) {
            Log.w(TAG, "work rejected — plugin is shutting down");
            return false;
        }
    }

    // The two tabs
    private static final int PAGE_LAYERS = 0;
    private static final int PAGE_POSITION = 1;

    private View mainView;
    private FrameLayout pageContainer;
    private View layersPageView, positionPageView;
    private View tabLayers, tabPosition;
    private int currentPage = PAGE_LAYERS;

    // Pages over the tabs, with their own back button: account, add layer, one layer, team
    private FrameLayout overlayContainer;
    /** The tabs and their page, behind {@link #overlayContainer}. */
    private View tabsView;
    private View accountPageView, addLayerPageView, layerPageView, teamPageView;
    private ImageButton accountBtn;

    // Account and settings page
    private View ssoLoginBtn, logoutBtn;
    private TextView authStatusText, totalCountText, deviceLayersText;

    // Add layer page
    private View addPublicLayerBtn;
    private EditText publicLayerUrlEdit;

    // Page of one layer. openLayer is null while that page is closed.
    private ArcGISLayer openLayer;

    // OAuth WebView overlay (lives in main_layout, covers everything during sign-in)
    private FrameLayout oauthWebViewContainer;
    /** Held so {@link #hideOAuthWebView()} can actually destroy it — {@code removeAllViews()}
     * alone leaks the renderer process, its native heap, and a strong reference to ATAK's
     * Activity on every sign-in attempt (Appendix A §6). */
    private WebView oauthWebView;
    private View oauthKeyboardListenerTarget;
    private android.view.ViewTreeObserver.OnGlobalLayoutListener oauthKeyboardListener;

    // My position page
    private Switch sendSwitch;
    /** True while the operator with a team is looking for another one. */
    private boolean switchingTeam = false;

    // Team page: paste a team's link, or start a new team
    private EditText teamNameEdit, teamLinkEdit;
    private View teamActionBtn;
    private TextView teamStatusText;
    private boolean joiningTeam;

    // Layers page. Plain containers, not ListViews, so the whole page scrolls as one unit.
    private LinearLayout deviceLayersList, accountLayersList, sharedLayersList;
    private boolean accountLayersExpanded = true;

    // Bulk "Update all" control on the Layers page, plus its re-entrancy flag: a second tap
    // while a sweep is still running would double-dispatch every layer and race the two
    // sets of markers through removeLayerItems() (the class of bug C-26 describes).
    private View updateAllLayersBtn;
    private boolean updateAllInFlight;

    // Data
    private final List<ArcGISLayer> privateLayers = new ArrayList<>();
    private final List<ArcGISLayer> publicLayers  = new ArrayList<>();
    private final List<ArcGISLayer> sharedPrivateLayers = new ArrayList<>();
    private final List<ArcGISLayer> sharedWithMeLayers = new ArrayList<>();
    private String pliLayerUrl = null;

    /** The ATAK map items (Markers for points, Polylines for lines/polygons) of each layer URL. */
    private final LayerDrawing<MapItem> layerDrawing =
            new LayerDrawing<>(new LayerDrawing.Surface<MapItem>() {
                @Override
                public void add(MapItem item) {
                    getMapView().getRootGroup().addItem(item);
                }

                @Override
                public void remove(MapItem item) {
                    getMapView().getRootGroup().removeItem(item);
                }

                @Override
                public String uid(MapItem item) {
                    return item.getUID();
                }

                @Override
                public boolean isShown(MapItem item) {
                    return item.getVisible();
                }

                @Override
                public void setShown(MapItem item, boolean shown) {
                    item.setVisible(shown);
                }
            });

    /** Display configs keyed by layer URL, populated when a v:2 (or v:1 display) QR is scanned. */
    private final Map<String, DisplayConfig> layerDisplayConfigs = new HashMap<>();

    private final PliHistoryOverlay pliHistoryOverlay;

    public FeatureLinkDropDownReceiver(MapView mapView, Context context,
            PliHistoryOverlay pliHistoryOverlay) {
        super(mapView);
        this.pluginContext     = context;
        this.pliHistoryOverlay = pliHistoryOverlay;
        this.prefs             = mapView.getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.authManager       = new ArcGISAuthManager(prefs);
        this.restClient        = new ArcGISRestClient();
        // Every authenticated request checks its own host: the token goes only to the signed-in
        // portal (or the arcgis.com family for ArcGIS Online) or to a host the operator approved.
        this.restClient.setTokenGate(authManager::holdsCredentialsFor);

        mainView         = LayoutInflater.from(context).inflate(R.layout.main_layout,    null);
        layersPageView   = LayoutInflater.from(context).inflate(R.layout.page_layers,    null);
        positionPageView = LayoutInflater.from(context).inflate(R.layout.page_position,  null);
        accountPageView  = LayoutInflater.from(context).inflate(R.layout.page_account,   null);
        addLayerPageView = LayoutInflater.from(context).inflate(R.layout.page_add_layer, null);
        layerPageView    = LayoutInflater.from(context).inflate(R.layout.page_layer,     null);
        teamPageView     = LayoutInflater.from(context).inflate(R.layout.page_team,      null);

        pageContainer         = mainView.findViewById(R.id.page_container);
        overlayContainer      = mainView.findViewById(R.id.overlay_container);
        tabsView              = mainView.findViewById(R.id.tabs_view);
        oauthWebViewContainer = mainView.findViewById(R.id.oauth_webview_container);
        tabLayers   = mainView.findViewById(R.id.tab_layers);
        tabPosition = mainView.findViewById(R.id.tab_position);
        accountBtn  = mainView.findViewById(R.id.account_btn);

        tabLayers.setOnClickListener(v   -> navigatePage(PAGE_LAYERS));
        tabPosition.setOnClickListener(v -> navigatePage(PAGE_POSITION));
        accountBtn.setOnClickListener(v  -> showAccountPage());

        setupSwipeGesture(pageContainer);
        wireLayersPageViews();
        wirePositionPageViews();
        wireAccountPageView();
        wireAddLayerPageView();
        wireLayerPageViews();
        wireTeamPageViews();

        loadSavedData();
        navigatePage(PAGE_LAYERS);
        refreshWhileShown();

        registerPrefFileResultReceiver();
        checkForUpdate();
    }

    /** How often "updated 1 min ago" is written again while the panel is open. */
    private static final long TIME_TEXT_TICK_MS = 15_000L;

    /** The panel is brought up to date when it opens. While it is closed nothing is redrawn. */
    private void refreshWhileShown() {
        final Runnable tick = new Runnable() {
            @Override
            public void run() {
                countHidden();
                LayerListAdapter.refreshLines(deviceLayersList);
                syncLayerDetails();
                mainHandler.postDelayed(this, TIME_TEXT_TICK_MS);
            }
        };
        mainView.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override
            public void onViewAttachedToWindow(View v) {
                syncAccountState();
                syncPositionPage();
                refreshLayersList();
                mainHandler.postDelayed(tick, TIME_TEXT_TICK_MS);
            }

            @Override
            public void onViewDetachedFromWindow(View v) {
                mainHandler.removeCallbacks(tick);
            }
        });
    }

    /** Shows a line under the header when a newer FeatureLink is out for this ATAK version. Without
     * a connection nothing happens; the next ATAK start checks again. */
    private void checkForUpdate() {
        // versionName is "2.12.14+atak5.6"
        String[] build = BuildConfig.VERSION_NAME.split("\\+");
        if (build.length != 2) return;
        String installed = build[0], app = build[1];
        submit(bgExecutor, () -> {
            try {
                String newer = UpdateCheck.findNewer(app, installed);
                if (newer == null) return;
                postToUi(() -> {
                    TextView banner = mainView.findViewById(R.id.update_banner);
                    banner.setText(pluginContext.getString(R.string.update_available,
                            newer, app.replace("atak", ""), installed));
                    banner.setOnClickListener(v -> openInBrowser(UpdateCheck.RELEASE_URL));
                    banner.setVisibility(View.VISIBLE);
                });
            } catch (Exception e) {
                Log.d(TAG, "update check failed: " + e.getMessage());
            }
        });
    }

    private void openInBrowser(String url) {
        try {
            getMapView().getContext().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (android.content.ActivityNotFoundException e) {
            Toast.makeText(getMapView().getContext(), url, Toast.LENGTH_LONG).show();
        }
    }

    // -------------------------------------------------------------------------
    // Overlay pages: pushed over the tabs, with their own back button
    // -------------------------------------------------------------------------

    private void showOverlay(View page) {
        openLayer = null;
        overlayContainer.removeAllViews();
        overlayContainer.addView(page);
        overlayContainer.setVisibility(View.VISIBLE);
        // The page covers the tabs, so a screen reader must not read what is behind it.
        tabsView.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
    }

    private void showAccountPage() {
        showOverlay(accountPageView);
        syncAccountState();
    }

    /** The account page shows how signing in goes, so every sign-in button leads there. */
    private void signInFromAnywhere() {
        showAccountPage();
        performSsoLogin();
    }

    private void showAddLayerPage() {
        PanelViews.show(addLayerPageView.findViewById(R.id.add_layer_account_view),
                !authManager.isAuthenticated());
        showOverlay(addLayerPageView);
    }

    private boolean isOverlayShowing() {
        return overlayContainer.getVisibility() == View.VISIBLE;
    }

    private void hideOverlay() {
        openLayer = null;
        overlayContainer.removeAllViews();
        overlayContainer.setVisibility(View.GONE);
        tabsView.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    /** A dialog in the panel's look. */
    private PanelDialog dialog(String title) {
        return new PanelDialog(getMapView().getContext(), pluginContext).title(title);
    }

    private void confirmClearAllLayers() {
        dialog("Remove all layers?")
                .message("This takes every layer, its markers and its symbols off this device. "
                        + "Nothing is deleted in ArcGIS.")
                .mainButton("Remove all", this::clearAllLayers)
                .button("Cancel", null)
                .show();
    }

    /** Wipes every layer from the Layers page. The list of the ArcGIS account comes back on the
     * next refresh or sign-in since nothing here is excluded, but downloaded private/public layers and their markers/display configs are gone for good on
     * this device (they still exist server-side). */
    private void clearAllLayers() {
        List<ArcGISLayer> all = new ArrayList<>();
        all.addAll(privateLayers);
        all.addAll(sharedPrivateLayers);
        all.addAll(publicLayers);
        for (ArcGISLayer layer : all) removeLayerItems(layer);

        privateLayers.clear();
        sharedPrivateLayers.clear();
        publicLayers.clear();
        sharedWithMeLayers.clear();
        layerDisplayConfigs.clear();

        savePrivateLayers();
        saveSharedPrivateLayers();
        savePublicLayers();
        saveSharedWithMeLayers();
        saveDisplayConfigs();

        refreshFeatureCounts();
        refreshLayersList();
        Toast.makeText(pluginContext, "All layers removed", Toast.LENGTH_SHORT).show();
    }

    // -------------------------------------------------------------------------
    // Page navigation
    // -------------------------------------------------------------------------

    private void navigatePage(int page) {
        if (page != PAGE_LAYERS && page != PAGE_POSITION) return;
        currentPage = page;
        pageContainer.removeAllViews();
        if (page == PAGE_LAYERS) {
            pageContainer.addView(layersPageView);
            refreshLayersList();
            refreshFeatureCounts();
        } else {
            switchingTeam = false;
            pageContainer.addView(positionPageView);
            syncPositionPage();
        }
        markTab(tabLayers, page == PAGE_LAYERS);
        markTab(tabPosition, page == PAGE_POSITION);
    }

    private static void markTab(View tab, boolean selected) {
        tab.setSelected(selected);
        // The TextView keeps its style's font; only the selected tab is bold.
        ((TextView) tab).setTypeface(tab.getResources().getFont(
                selected ? R.font.overpass_bold : R.font.overpass_regular));
    }

    private void setupSwipeGesture(View target) {
        GestureDetector gd = new GestureDetector(pluginContext,
                new GestureDetector.SimpleOnGestureListener() {
                    @Override
                    public boolean onFling(MotionEvent e1, MotionEvent e2,
                            float vX, float vY) {
                        if (e1 == null || e2 == null) return false;
                        float dx = e2.getX() - e1.getX();
                        if (Math.abs(dx) > 150 && Math.abs(vX) > 100) {
                            navigatePage(dx < 0 ? currentPage + 1 : currentPage - 1);
                            return true;
                        }
                        return false;
                    }
                });
        target.setOnTouchListener((v, event) -> gd.onTouchEvent(event));
    }

    // -------------------------------------------------------------------------
    // Account and settings page
    // -------------------------------------------------------------------------

    private void wireAccountPageView() {
        authStatusText   = accountPageView.findViewById(R.id.auth_status_text);
        totalCountText   = accountPageView.findViewById(R.id.total_count_text);
        deviceLayersText = accountPageView.findViewById(R.id.device_layers_text);

        accountPageView.findViewById(R.id.account_back_btn).setOnClickListener(v -> hideOverlay());
        ssoLoginBtn = PanelViews.button(accountPageView, R.id.sso_login_btn, v -> performSsoLogin());
        logoutBtn   = PanelViews.button(accountPageView, R.id.logout_btn, v -> performLogout());
        PanelViews.button(accountPageView, R.id.count_again_btn, v -> {
            totalCountText.setText("Counting…");
            refreshFeatureCounts();
        });
        PanelViews.button(accountPageView, R.id.clear_layers_btn, v -> confirmClearAllLayers());
    }

    private void syncAccountState() {
        boolean authed = authManager.isAuthenticated();
        PanelViews.show(ssoLoginBtn, !authed);
        PanelViews.show(logoutBtn, authed);
        showAuthStatus(authed ? "Signed in as " + authManager.getUsername()
                : "Not signed in. Sign in to get your own layers and to send your position.", false);
        accountBtn.setContentDescription(authed
                ? "Account and settings, signed in" : "Account and settings, not signed in");
    }

    private void showAuthStatus(String text, boolean problem) {
        authStatusText.setText(text);
        authStatusText.setTextColor(pluginContext.getColor(
                problem ? R.color.fl_destructive : R.color.fl_text_quiet));
    }

    // -------------------------------------------------------------------------
    // Add layer page
    // -------------------------------------------------------------------------

    private void wireAddLayerPageView() {
        publicLayerUrlEdit = addLayerPageView.findViewById(R.id.public_layer_url_edit);
        addPublicLayerBtn  = PanelViews.button(addLayerPageView, R.id.add_public_layer_btn,
                v -> addPublicLayer());
        PanelViews.button(addLayerPageView, R.id.scan_layer_qr_btn, v -> startQrScan());
        PanelViews.button(addLayerPageView, R.id.upload_pref_btn, v -> showPrefFileDialog());
        PanelViews.button(addLayerPageView, R.id.add_layer_sign_in_btn, v -> signInFromAnywhere());
        addLayerPageView.findViewById(R.id.add_layer_back_btn).setOnClickListener(v -> hideOverlay());
    }

    // -------------------------------------------------------------------------
    // My position page
    // -------------------------------------------------------------------------

    private void wirePositionPageViews() {
        View page = positionPageView;
        PanelViews.button(page, R.id.team_sign_in_btn, v -> signInFromAnywhere());
        PanelViews.button(page, R.id.team_scan_btn,    v -> startQrScan());
        PanelViews.button(page, R.id.team_link_btn,    v -> showTeamPage(true));
        PanelViews.button(page, R.id.team_new_btn,     v -> showTeamPage(false));
        PanelViews.button(page, R.id.team_keep_btn,    v -> setSwitchingTeam(false));
        PanelViews.button(page, R.id.team_invite_btn,  v -> showQrCodeDialog());
        PanelViews.button(page, R.id.team_switch_btn,  v -> setSwitchingTeam(true));
        PanelViews.button(page, R.id.team_finish_btn,  v -> askKeepOrDeletePosition());

        sendSwitch = page.findViewById(R.id.team_send_switch);
        sendSwitch.setOnCheckedChangeListener((btn, checked) -> {
            // Appendix A §5: syncPositionPage() calls setChecked() every time the tab is shown,
            // which fired this listener, which restarted the scheduler and reset its
            // 30 s phase — so an operator who switches tabs often may never actually send a
            // position report. Programmatic changes are suppressed.
            if (suppressAutoSendListener) return;
            prefs.edit().putBoolean(PREF_PLI_AUTO_SEND, checked).apply();
            if (checked) startPliScheduler();
            else         stopPliScheduler();
            syncPositionPage();
        });
    }

    private void setSwitchingTeam(boolean switching) {
        switchingTeam = switching;
        syncPositionPage();
    }

    private boolean hasTeam() {
        return pliLayerUrl != null && !pliLayerUrl.isEmpty();
    }

    /** The team is an ArcGIS layer, so it goes by that layer's service name. */
    private String teamName() {
        String name = ArcGISLayer.serviceName(pliLayerUrl);
        return name.isEmpty() ? "your team" : name;
    }

    private void syncPositionPage() {
        View page = positionPageView;
        boolean authed = authManager.isAuthenticated();
        boolean ready = authed && hasTeam() && !switchingTeam;
        PanelViews.show(page.findViewById(R.id.team_send_view), ready);
        PanelViews.show(page.findViewById(R.id.team_choose_view), !ready);

        TextView title = page.findViewById(R.id.team_choose_title);
        TextView text  = page.findViewById(R.id.team_choose_text);
        if (!authed && hasTeam()) {
            title.setText("Sign in to send your position");
            text.setText("Your team is " + teamName() + ".");
        } else {
            title.setText(hasTeam() ? "Switch to another team" : "Share your position with a team");
            text.setText(authed ? "Your team sees you on their ArcGIS layer."
                    : "Your team sees you on their ArcGIS layer. Sign in first, then join or start "
                      + "a team.");
        }
        PanelViews.show(page.findViewById(R.id.team_sign_in_btn), !authed);
        PanelViews.show(page.findViewById(R.id.team_ways_view), authed);
        View keep = page.findViewById(R.id.team_keep_btn);
        PanelViews.show(keep, authed && hasTeam());
        ((TextView) ((android.view.ViewGroup) keep).getChildAt(0)).setText("Stay with " + teamName());

        boolean sending = prefs.getBoolean(PREF_PLI_AUTO_SEND, false);
        ((TextView) page.findViewById(R.id.team_send_title)).setText(
                (sending ? "Sending to " : "Not sending to ") + teamName());
        ((TextView) page.findViewById(R.id.team_send_text)).setText(
                sending ? "Every 30 seconds" : "Turn on to send every 30 seconds");
        suppressAutoSendListener = true;
        try {
            sendSwitch.setChecked(sending);
        } finally {
            suppressAutoSendListener = false;
        }
    }

    // -------------------------------------------------------------------------
    // Team page: paste a team's link, or start a new team
    // -------------------------------------------------------------------------

    private void wireTeamPageViews() {
        teamNameEdit   = teamPageView.findViewById(R.id.team_name_edit);
        teamLinkEdit   = teamPageView.findViewById(R.id.team_link_edit);
        teamStatusText = teamPageView.findViewById(R.id.team_status_text);
        teamPageView.findViewById(R.id.team_back_btn).setOnClickListener(v -> hideOverlay());
        teamPageView.findViewById(R.id.team_link_scan_btn).setOnClickListener(v -> startPliUrlQrScan());
        teamActionBtn = PanelViews.button(teamPageView, R.id.team_action_btn, v -> {
            if (joiningTeam) joinPliLayer();
            else             createPliLayer();
        });
    }

    private void showTeamPage(boolean joining) {
        joiningTeam = joining;
        ((TextView) teamPageView.findViewById(R.id.team_title)).setText(
                joining ? "Paste a link" : "Start a new team");
        ((TextView) teamPageView.findViewById(R.id.team_help_text)).setText(joining
                ? "Paste the link of your team's ArcGIS layer."
                : "This makes a layer for the team in your ArcGIS account. Then you can invite "
                  + "others with a code.");
        PanelViews.show(teamPageView.findViewById(R.id.team_link_row), joining);
        PanelViews.show(teamNameEdit, !joining);
        ((TextView) ((android.view.ViewGroup) teamActionBtn).getChildAt(0)).setText(
                joining ? "Join team" : "Start team");
        if (joining && hasTeam()) teamLinkEdit.setText(pliLayerUrl);
        // Disabled means a new team is still being made; its progress stays readable.
        if (teamActionBtn.isEnabled()) teamStatusText.setText("");
        showOverlay(teamPageView);
    }

    /** After a team was joined, started or scanned. */
    private void showTeamJoined(String message) {
        switchingTeam = false;
        hideOverlay();
        navigatePage(PAGE_POSITION);
        Toast.makeText(pluginContext, message, Toast.LENGTH_LONG).show();
    }

    // -------------------------------------------------------------------------
    // Feature counts
    // -------------------------------------------------------------------------

    /** Coalesces rapid taps: each sweep supersedes the previous one's UI update rather
     * than enqueuing five full N-request sweeps (Appendix A §12.4). */
    private final java.util.concurrent.atomic.AtomicInteger statsGeneration =
            new java.util.concurrent.atomic.AtomicInteger();

    private void refreshFeatureCounts() {
        final List<ArcGISLayer> privateSnap = new ArrayList<>(privateLayers);
        final List<ArcGISLayer> sharedWithMeSnap = new ArrayList<>(sharedWithMeLayers);
        final List<ArcGISLayer> sharedPrivateSnap = new ArrayList<>(sharedPrivateLayers);
        final List<ArcGISLayer> publicSnap = new ArrayList<>(publicLayers);
        final int generation = statsGeneration.incrementAndGet();

        // C-28 — this whole sweep moves to the BACKGROUND pool. It fires on every Layers-tab tap,
        // and previously issued one blocking returnCountOnly request per layer, serially, on the
        // same 2-thread pool everything else used: with 40 layers and a 300 ms RTT that is 12 s
        // of serial I/O on the most-used navigation action, and 10 minutes on a degraded link.
        submit(statsExecutor, () -> {
            final String token = authManager.getToken();

            // Batched rather than serial: the counts are independent, so they are issued
            // concurrently across the background pool and joined here, on the dedicated
            // coordinator thread (see statsExecutor's comment for why that separation matters).
            final List<ArcGISLayer> all = new ArrayList<>();
            final List<String> scopes = new ArrayList<>();
            for (ArcGISLayer l : privateSnap)       { all.add(l); scopes.add("private"); }
            for (ArcGISLayer l : sharedWithMeSnap)  { all.add(l); scopes.add("private"); }
            for (ArcGISLayer l : sharedPrivateSnap) { all.add(l); scopes.add("private"); }
            for (ArcGISLayer l : publicSnap)        { all.add(l); scopes.add("public");  }

            final long[] counts = new long[all.size()];
            final String[] cantShow = new String[all.size()];
            final List<java.util.concurrent.Callable<Long>> tasks = new ArrayList<>(all.size());
            for (int i = 0; i < all.size(); i++) {
                final int index = i;
                final ArcGISLayer layer = all.get(i);
                final String t = "public".equals(scopes.get(i)) ? null : token;
                tasks.add(() -> cachedCount(layer.url, t, reason -> cantShow[index] = reason));
            }
            try {
                List<java.util.concurrent.Future<Long>> futures = bgExecutor.invokeAll(tasks);
                for (int i = 0; i < futures.size(); i++) {
                    try {
                        counts[i] = futures.get(i).get();
                    } catch (Exception e) {
                        counts[i] = -1;
                    }
                }
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                return;
            }

            long total = 0;
            int failed = 0;
            for (long count : counts) {
                // A failed count is -1. Adding it into the running total silently reduced the
                // total by 1 per failed layer, and could take it negative (Appendix A §8).
                // Failed layers are excluded and reported separately.
                if (count >= 0) total += count; else failed++;
            }

            final long totalFinal = total;
            final int failedFinal = failed;
            postToUi(() -> {
                // A newer sweep already finished — discard this stale result.
                if (generation != statsGeneration.get()) return;
                for (int i = 0; i < all.size(); i++) {
                    all.get(i).featureCount = counts[i];
                    all.get(i).cantShow = cantShow[i] == null ? "" : cantShow[i];
                }
                totalCountText.setText(totalText(totalFinal, all.size(), failedFinal));
                refreshLayersList();
            });
        });
    }

    private static String totalText(long features, int layers, int failed) {
        if (layers == 0) return "No layers to count";
        if (failed == layers) return "ArcGIS did not answer. Check your connection.";
        return ArcGISLayer.countText(features, "feature") + " in "
                + ArcGISLayer.countText(layers - failed, "layer")
                + (failed == 0 ? "" : ". " + ArcGISLayer.countText(failed, "layer")
                        + " could not be counted.");
    }

    /** @param cantShow told why, when the layer can't be shown however often it is tried */
    private long cachedCount(String url, String token,
            java.util.function.Consumer<String> cantShow) {
        if (url == null || url.isEmpty()) return 0;
        try {
            return restClient.queryFeatureCount(url, token);
        } catch (Exception e) {
            Log.w(TAG, "Count query failed for " + ArcGISLayer.canonicalUrl(url) + ": "
                    + describeFailure(e));
            if (e instanceof ArcGISRestClient.ArcGisException) {
                cantShow.accept(((ArcGISRestClient.ArcGisException) e).cantShowReason());
            }
            return -1;
        }
    }

    // -------------------------------------------------------------------------
    // Authentication
    // -------------------------------------------------------------------------

    private void performSsoLogin() {
        launchOAuthWebView("https://www.arcgis.com");
    }

    private void launchOAuthWebView(String portal) {
        String authUrl = authManager.startOAuthFlow(portal);
        if (authUrl == null) {
            Toast.makeText(pluginContext, "Failed to start sign-in", Toast.LENGTH_SHORT).show();
            return;
        }
        showAuthStatus("Signing in…", false);

        Context ctx = getMapView().getContext();

        // WebView must use mapView context — ATAK plugin requirement
        WebView webView = new WebView(ctx);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith("featurelink://auth")) {
                    Uri uri  = Uri.parse(url);
                    String code  = uri.getQueryParameter("code");
                    String state = uri.getQueryParameter("state");   // C-09
                    String error = uri.getQueryParameter("error");
                    String desc  = uri.getQueryParameter("error_description");
                    hideOAuthWebView();
                    postToUi(() -> handlePendingOAuthCode(code, state,
                            error != null ? (desc != null ? desc : error) : null));
                    return true;
                }
                return false;
            }
        });
        // Appendix A §6: this WebView loads a third-party (Esri) origin inside ATAK's process
        // with JavaScript and DOM storage enabled. Deny it every file-system capability it does
        // not need, so an Esri open redirect or a compromised portal page cannot reach file://.
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);
        webView.getSettings().setAllowFileAccessFromFileURLs(false);
        webView.getSettings().setAllowUniversalAccessFromFileURLs(false);
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            webView.getSettings().setSafeBrowsingEnabled(true);
        }
        oauthWebView = webView;

        View header = LayoutInflater.from(pluginContext).inflate(R.layout.oauth_header, null);
        PanelViews.button(header, R.id.oauth_cancel_btn, v -> {
            hideOAuthWebView();
            // Appendix A §4: cancelling used to leave the PKCE verifier on disk indefinitely.
            authManager.cancelOAuthFlow();
            showAuthStatus("Sign-in cancelled", false);
        });

        // Stack: header on top, WebView fills the rest
        LinearLayout overlay = new LinearLayout(ctx);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.addView(header, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        overlay.addView(webView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        oauthWebViewContainer.removeAllViews();
        oauthWebViewContainer.addView(overlay);
        oauthWebViewContainer.setVisibility(View.VISIBLE);
        webView.loadUrl(authUrl);

        // Hide the "Sign in to ArcGIS" header while the keyboard is up so the field the
        // user is typing into isn't pushed out of view on a small drop-down panel.
        watchKeyboardToToggle(ctx, header);
    }

    /**
     * Hides {@code toHide} whenever the on-screen keyboard is visible and restores it once
     * the keyboard is dismissed. Cleaned up automatically in {@link #hideOAuthWebView()}.
     */
    private void watchKeyboardToToggle(Context ctx, View toHide) {
        if (!(ctx instanceof android.app.Activity)) return;
        View decorView = ((android.app.Activity) ctx).getWindow().getDecorView();
        oauthKeyboardListenerTarget = decorView;
        oauthKeyboardListener = () -> {
            android.graphics.Rect visibleFrame = new android.graphics.Rect();
            decorView.getWindowVisibleDisplayFrame(visibleFrame);
            int screenHeight = decorView.getRootView().getHeight();
            boolean keyboardVisible = screenHeight > 0
                    && (screenHeight - visibleFrame.bottom) > screenHeight * 0.15;
            toHide.setVisibility(keyboardVisible ? View.GONE : View.VISIBLE);
        };
        decorView.getViewTreeObserver().addOnGlobalLayoutListener(oauthKeyboardListener);
    }

    private void hideOAuthWebView() {
        if (oauthKeyboardListenerTarget != null && oauthKeyboardListener != null) {
            oauthKeyboardListenerTarget.getViewTreeObserver()
                    .removeOnGlobalLayoutListener(oauthKeyboardListener);
            oauthKeyboardListenerTarget = null;
            oauthKeyboardListener = null;
        }
        oauthWebViewContainer.removeAllViews();
        oauthWebViewContainer.setVisibility(View.GONE);
        if (oauthWebView != null) {
            try {
                oauthWebView.stopLoading();
                oauthWebView.loadUrl("about:blank");
                oauthWebView.destroy();
            } catch (Exception e) {
                Log.w(TAG, "WebView teardown failed", e);
            }
            oauthWebView = null;
        }
    }

    private void handlePendingOAuthCode(String code, String state, String error) {
        if (error != null) {
            authManager.cancelOAuthFlow();
            showAuthStatus("Sign-in failed: " + error, true);
            return;
        }
        if (code == null) {
            // Appendix A §8: this used to return silently, leaving the UI reading "Signing in…"
            // forever after a malformed callback.
            authManager.cancelOAuthFlow();
            showAuthStatus("Sign-in failed: ArcGIS sent no sign-in code. Try again.", true);
            return;
        }

        showAuthStatus("Completing sign-in…", false);
        authManager.handleAuthCode(code, state, executor, mainHandler,
                () -> {
                    prefs.edit().putString(PREF_PORTAL_URL, "https://www.arcgis.com").apply();
                    syncAccountState();
                    fetchUserLayers();
                    syncPositionPage();
                },
                message -> showAuthStatus("Sign-in failed: " + message, true)
        );
    }

    private void performLogout() {
        authManager.logout();
        privateLayers.clear();
        sharedWithMeLayers.clear();
        prefs.edit().remove(PREF_PORTAL_URL).apply();
        syncAccountState();
        refreshLayersList();
        syncPositionPage();
    }

    private void fetchUserLayers() {
        String username = authManager.getUsername();
        String portal   = prefs.getString(PREF_PORTAL_URL, "https://www.arcgis.com");
        if (username == null || !authManager.isAuthenticated()) return;

        showAuthStatus("Loading layers…", false);
        submit(executor, () -> {
            // Off the UI thread: getToken() can need a network refresh (see ArcGISAuthManager).
            final String token = authManager.getToken();
            if (token == null) {
                postToUi(() -> showAuthStatus("Sign in to load your ArcGIS layers", true));
                return;
            }
            List<ArcGISLayer> owned  = restClient.searchUserLayers(portal, token, username);
            List<ArcGISLayer> shared = restClient.searchSharedWithMeLayers(portal, token, username);
            Log.d(TAG, "fetchUserLayers: username=" + username + " owned=" + owned.size()
                    + " shared=" + shared.size());
            for (ArcGISLayer l : shared) {
                Log.d(TAG, "fetchUserLayers: shared item name=" + l.name + " owner=" + l.sharedBy);
            }
            postToUi(() -> {
                Set<String> excluded = getExcludedPrivateUrls();
                List<ArcGISLayer> onDevice = deviceLayers();

                privateLayers.clear();
                for (ArcGISLayer l : ArcGISLayer.notListedYet(owned, onDevice)) {
                    // Already downloaded onto this device (see moveMyArcGisLayerOnDownload) —
                    // it is now an on-device layer, not one to browse.
                    if (excluded.contains(l.url)) continue;
                    l.type = "private";
                    privateLayers.add(l);
                }
                restoreLayerPreferences(privateLayers, PREF_LAYERS_JSON);
                savePrivateLayers();

                // Cross-check against the owned-layers result by URL rather than trusting only
                // searchSharedWithMeLayers()'s owner-string comparison — ArcGIS Online can format
                // a username differently between the group-search "owner" field and the OAuth
                // username, so an owned item shared into the user's own group could otherwise
                // slip past that check and land here too.
                List<ArcGISLayer> held = new ArrayList<>(onDevice);
                held.addAll(owned);

                sharedWithMeLayers.clear();
                for (ArcGISLayer l : ArcGISLayer.notListedYet(shared, held)) {
                    if (excluded.contains(l.url)) continue;
                    l.type = "private";
                    sharedWithMeLayers.add(l);
                }
                restoreLayerPreferences(sharedWithMeLayers, PREF_SHARED_WITH_ME_LAYERS_JSON);
                saveSharedWithMeLayers();

                syncAccountState();
                refreshFeatureCounts();
                refreshLayersList();
                syncPositionPage();
            });
        });
    }

    // -------------------------------------------------------------------------
    // Layers page
    // -------------------------------------------------------------------------

    private void wireLayersPageViews() {
        View page = layersPageView;
        deviceLayersList  = page.findViewById(R.id.device_layers_list);
        accountLayersList = page.findViewById(R.id.account_layers_list);
        sharedLayersList  = page.findViewById(R.id.shared_layers_list);
        PanelViews.button(page, R.id.open_add_layer_btn, v -> showAddLayerPage());
        PanelViews.button(page, R.id.no_layers_sign_in_btn, v -> signInFromAnywhere());
        updateAllLayersBtn = page.findViewById(R.id.update_all_layers_btn);
        updateAllLayersBtn.setOnClickListener(v -> updateAllLayers());
        page.findViewById(R.id.refresh_account_layers_btn).setOnClickListener(v -> {
            Toast.makeText(pluginContext, "Checking your ArcGIS account…", Toast.LENGTH_SHORT).show();
            fetchUserLayers();
        });
        page.findViewById(R.id.toggle_account_layers_btn).setOnClickListener(v -> {
            accountLayersExpanded = !accountLayersExpanded;
            prefs.edit().putBoolean(PREF_SECTION_PRIVATE_EXPANDED, accountLayersExpanded).apply();
            refreshLayersList();
        });
    }

    /** Layers held on this device, public ones first. The rest are only listed by the account. */
    private List<ArcGISLayer> deviceLayers() {
        List<ArcGISLayer> layers = new ArrayList<>(publicLayers);
        layers.addAll(sharedPrivateLayers);
        return layers;
    }

    private boolean isOnDevice(ArcGISLayer layer) {
        return publicLayers.contains(layer) || sharedPrivateLayers.contains(layer);
    }

    /** Looks up how much of each layer ATAK is really showing: Overlay Manager can hide items. */
    private void countHidden() {
        for (ArcGISLayer layer : deviceLayers()) {
            layer.hiddenCount = layer.visible && layer.onMapCount > 0
                    ? Math.max(0, layer.onMapCount - layerDrawing.shownCount(layer.url)) : 0;
        }
    }

    /** Redraws the Layers page and the open layer's page, if the panel is open at all. */
    private void refreshLayersList() {
        if (!mainView.isAttachedToWindow()) return;

        countHidden();
        List<ArcGISLayer> onDevice = deviceLayers();
        int onMap = 0;
        for (ArcGISLayer l : onDevice) {
            boolean allHidden = l.hiddenCount > 0 && l.hiddenCount == l.onMapCount;
            if (l.visible && l.onMapCount >= 0 && !allHidden) onMap++;
        }
        boolean authed = authManager.isAuthenticated();
        int inAccount = authed ? privateLayers.size() + sharedWithMeLayers.size() : 0;

        ((TextView) layersPageView.findViewById(R.id.layers_count_text)).setText(
                onDevice.isEmpty() ? ""
                : onMap == onDevice.size() ? ArcGISLayer.countText(onMap, "layer") + " on the map"
                : onMap + " of " + ArcGISLayer.countText(onDevice.size(), "layer") + " on the map");
        PanelViews.show(updateAllLayersBtn, !onDevice.isEmpty());
        ((TextView) layersPageView.findViewById(R.id.no_layers_text)).setText(
                inAccount > 0 ? "Get one of yours below, or add one with a code or a link."
                : authed ? "Tap Add layer to bring one in with a code or a link."
                : "Tap Add layer to bring one in with a code or a link. Sign in to get your own "
                  + "ArcGIS layers.");
        PanelViews.show(layersPageView.findViewById(R.id.no_layers_view), onDevice.isEmpty());
        PanelViews.show(layersPageView.findViewById(R.id.no_layers_sign_in_btn), !authed);
        populateLayerList(deviceLayersList, onDevice, true);

        PanelViews.show(layersPageView.findViewById(R.id.account_layers_section), authed);
        ((TextView) layersPageView.findViewById(R.id.account_layers_title)).setText(
                inAccount == 0 ? "Nothing more in your ArcGIS account"
                        : "In your ArcGIS account: " + inAccount);
        ImageButton toggle = layersPageView.findViewById(R.id.toggle_account_layers_btn);
        PanelViews.show(toggle, inAccount > 0);
        toggle.setImageResource(accountLayersExpanded
                ? R.drawable.ic_chevron_up : R.drawable.ic_chevron_down);
        toggle.setContentDescription((accountLayersExpanded ? "Hide" : "Show")
                + " the layers in your ArcGIS account");
        PanelViews.show(layersPageView.findViewById(R.id.account_layers_content),
                accountLayersExpanded && inAccount > 0);
        populateLayerList(accountLayersList, privateLayers, false);
        TextView sharedTitle = layersPageView.findViewById(R.id.shared_layers_title);
        PanelViews.show(sharedTitle, !sharedWithMeLayers.isEmpty());
        sharedTitle.setText("Shared with you: " + sharedWithMeLayers.size());
        populateLayerList(sharedLayersList, sharedWithMeLayers, false);

        deviceLayersText.setText(onDevice.isEmpty() ? "None"
                : ArcGISLayer.countText(onDevice.size(), "layer") + ", "
                        + sharedPrivateLayers.size() + " private");
        syncLayerPage();
    }

    /**
     * Fills a plain vertical container (rather than a ListView) so each list can grow to its
     * natural height and the whole page scrolls as one unit. Rows are reused, so a refresh in the
     * background doesn't move the scroll position or TalkBack's focus.
     */
    private void populateLayerList(LinearLayout container, List<ArcGISLayer> layers,
            boolean onDevice) {
        LayerListAdapter adapter = new LayerListAdapter(pluginContext, layers, onDevice,
                this::symbolsOf, this::showLayerPage, this::toggleLayerVisibility, this::getLayer);
        for (int i = 0; i < layers.size(); i++) {
            View old = container.getChildAt(i);
            View row = adapter.getView(i, old, container);
            if (old == null) container.addView(row);
        }
        int extra = container.getChildCount() - layers.size();
        if (extra > 0) container.removeViews(layers.size(), extra);
    }

    private LayerSymbols symbolsOf(ArcGISLayer layer) {
        return LayerSymbols.of(layerDisplayConfigs.get(layer.url), getMapView().getContext(),
                pluginContext.getResources().getDisplayMetrics().density);
    }

    // -------------------------------------------------------------------------
    // Page of one layer
    // -------------------------------------------------------------------------

    private void wireLayerPageViews() {
        View page = layerPageView;
        page.findViewById(R.id.layer_back_btn).setOnClickListener(v -> hideOverlay());
        PanelViews.button(page, R.id.layer_page_get_btn, v -> getLayer(openLayer));
        PanelViews.button(page, R.id.layer_refresh_btn,  v -> chooseRefresh(openLayer));
        PanelViews.button(page, R.id.layer_filter_btn,   v -> onLayerFilter(openLayer));
        PanelViews.button(page, R.id.layer_update_btn,   v -> {
            Toast.makeText(pluginContext, "Updating " + openLayer.name + "…",
                    Toast.LENGTH_SHORT).show();
            downloadLayer(openLayer);
        });
        PanelViews.button(page, R.id.layer_share_btn,    v -> onLayerShare(openLayer));
        PanelViews.button(page, R.id.layer_remove_btn,   v -> {
            if ("public".equals(openLayer.type)) confirmRemovePublicLayer(openLayer);
            else                                 onLayerDelete(openLayer);
        });
    }

    private void showLayerPage(ArcGISLayer layer) {
        showOverlay(layerPageView);
        layerPageView.findViewById(R.id.layer_scroll).scrollTo(0, 0);
        openLayer = layer;
        syncLayerPage();
    }

    private void syncLayerPage() {
        if (openLayer == null) return;
        // The account's list is rebuilt on every fetch, so look the layer up again.
        final ArcGISLayer layer = findLayerByUrl(openLayer.url);
        if (layer == null) {
            hideOverlay();
            return;
        }
        openLayer = layer;
        View page = layerPageView;
        boolean onDevice = isOnDevice(layer);

        ((TextView) page.findViewById(R.id.layer_title)).setText(layer.name);
        ((ImageView) page.findViewById(R.id.layer_page_symbols))
                .setImageDrawable(symbolsOf(layer));
        PanelViews.show(page.findViewById(R.id.layer_get_view), !onDevice);
        PanelViews.show(page.findViewById(R.id.layer_page_get_btn), layer.cantShow.isEmpty());
        PanelViews.show(page.findViewById(R.id.layer_device_view), onDevice);

        String showText = onDevice ? "Show on map" : "Show on map once it is here";
        ((TextView) page.findViewById(R.id.layer_page_show_label)).setText(showText);
        Switch show = page.findViewById(R.id.layer_page_show_switch);
        show.setContentDescription(showText);
        PanelViews.show((View) show.getParent(), onDevice || layer.cantShow.isEmpty());
        show.setOnCheckedChangeListener(null);
        show.setChecked(layer.visible);
        show.setOnCheckedChangeListener((v, on) -> toggleLayerVisibility(layer));

        String refresh = layer.refreshText();
        ((TextView) page.findViewById(R.id.layer_refresh_text)).setText(refresh);
        page.findViewById(R.id.layer_refresh_btn).setContentDescription("Refresh every: " + refresh);
        String filter = LayerFilter.isActive(layer.where)
                ? LayerFilter.normalize(layer.where) : "Everything";
        ((TextView) page.findViewById(R.id.layer_filter_text)).setText(filter);
        page.findViewById(R.id.layer_filter_btn).setContentDescription("Show only: " + filter);
        syncLayerDetails();
    }

    private void syncLayerDetails() {
        if (openLayer == null) return;
        boolean onDevice = isOnDevice(openLayer);
        StringBuilder text = new StringBuilder(
                LayerListAdapter.line(openLayer, onDevice, System.currentTimeMillis())).append('.');
        if (!onDevice && !openLayer.cantShow.isEmpty()) {
            text.setLength(0);
            text.append(openLayer.cantShow);
        }
        if (onDevice) {
            if (!openLayer.problem.isEmpty()) {
                text.append(' ').append(openLayer.problem);
                if (!openLayer.problem.endsWith(".")) text.append('.');
            }
            if (openLayer.featureCount > 0) {
                text.append(' ').append(ArcGISLayer.countText(openLayer.featureCount, "feature"))
                        .append(" in ArcGIS.");
            }
            if (openLayer.hiddenCount > 0) {
                text.append(' ').append(ArcGISLayer.countText(openLayer.hiddenCount, "feature"))
                        .append(" hidden in ATAK's Overlay Manager. Switch this layer off and on"
                                + " to show everything.");
            }
            if (openLayer.onMapCount >= 0 && openLayer.notDrawnCount > 0) {
                text.append(' ').append(ArcGISLayer.countText(openLayer.notDrawnCount, "feature"))
                        .append(" can't be drawn: no position, or a kind FeatureLink can't show.");
            }
            if (openLayer.lastDownloadTruncated) {
                text.append(" There are more than FeatureLink can load, so the map is incomplete.");
            }
            text.append(layerDisplayConfigs.containsKey(openLayer.url)
                    ? " It comes with its own symbols."
                    : " It has no symbols of its own, so ATAK's markers are used.");
        }
        ((TextView) layerPageView.findViewById(R.id.layer_details_text)).setText(text);
    }

    /** Offered under "Refresh every", in seconds. 0 turns it off. */
    private static final int[] REFRESH_CHOICES = {0, 30, 60, 180, 300, 900, 1800, 3600};

    private void chooseRefresh(ArcGISLayer layer) {
        final String[] labels = new String[REFRESH_CHOICES.length + 1];
        int selected = -1;
        for (int i = 0; i < REFRESH_CHOICES.length; i++) {
            labels[i] = ArcGISLayer.refreshText(REFRESH_CHOICES[i]);
            if (layer.recurrenceMillis() == REFRESH_CHOICES[i] * 1000L) selected = i;
        }
        labels[REFRESH_CHOICES.length] = "Other";
        if (selected < 0) {
            selected = REFRESH_CHOICES.length;
            labels[selected] = "Other: " + layer.refreshText();
        }
        dialog("Refresh " + layer.name + " every")
                .choices(labels, selected, which -> {
                    if (which < REFRESH_CHOICES.length) setRefresh(layer, REFRESH_CHOICES[which]);
                    else typeRefresh(layer);
                })
                .button("Cancel", null)
                .show();
    }

    private void typeRefresh(ArcGISLayer layer) {
        PanelDialog dialog = dialog("Refresh every how many seconds?")
                .message("FeatureLink checks every " + RECURRENCE_TICK_SECONDS + " seconds which "
                        + "layers are due. 0 turns refreshing off.");
        final EditText input = dialog.input(String.valueOf(layer.recurrenceMillis() / 1000L), "");
        input.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
        input.setFilters(new android.text.InputFilter[]{
                new android.text.InputFilter.LengthFilter(5)});
        dialog.mainButtonIf("Save", () -> {
            try {
                setRefresh(layer, Integer.parseInt(input.getText().toString().trim()));
                return true;
            } catch (NumberFormatException e) {
                input.setError("Type a number of seconds");
                return false;
            }
        }).button("Cancel", null).show();
    }

    /** Saves only. The recurrence scheduler (checkLayerRecurrence()) picks the new value up on its
     * own next tick; no need to force an immediate re-download just from adjusting the interval. */
    private void setRefresh(ArcGISLayer layer, int seconds) {
        layer.recurrenceInterval = seconds;
        layer.recurrenceUnit = "s";
        saveLayerOfSection(layer);
        refreshLayersList();
    }

    /** Saves the list a given layer instance currently lives in.
     * Distinct from ArcGISLayer.type (which only tracks "private" vs "public" for auth-token
     * purposes — a shared-private layer still needs the recipient's own ArcGIS token to
     * download, so it keeps type="private" — list membership is what actually tells the lists
     * apart). */
    private void saveLayerOfSection(ArcGISLayer layer) {
        if (sharedPrivateLayers.contains(layer)) saveSharedPrivateLayers();
        else if (privateLayers.contains(layer)) savePrivateLayers();
        else savePublicLayers();
    }

    private void toggleLayerVisibility(ArcGISLayer layer) {
        layer.visible = !layer.visible;
        layerDrawing.setShown(layer.url, layer.visible);
        saveLayerOfSection(layer);
        refreshLayersList();
    }

    /** Puts a layer that only the account listed onto this device. */
    private void getLayer(ArcGISLayer layer) {
        if (isOnDevice(layer) || !layer.cantShow.isEmpty()) return;
        moveMyArcGisLayerOnDownload(layer);
        Toast.makeText(pluginContext, "Getting " + layer.name + "…", Toast.LENGTH_SHORT).show();
        downloadLayer(layer);
    }

    /** Moves a "My ArcGIS Layers"/"Shared with me" browse-list item onto the device once its
     * download button is tapped, landing it in Private Layers or Public Layers depending
     * on whether the ArcGIS item is shared to Everyone ({@link ArcGISLayer#access}) — from then on
     * it behaves like any other on-device layer in that section instead of staying in the browse
     * list. */
    private void moveMyArcGisLayerOnDownload(ArcGISLayer layer) {
        // Remember which browse section this came from, so removing the on-device copy later can
        // put the row back where the operator found it instead of making the layer disappear
        // from the plugin entirely.
        if (sharedWithMeLayers.remove(layer)) {
            layer.browseOrigin = "shared";
            saveSharedWithMeLayers();
        } else {
            layer.browseOrigin = "mine";
            privateLayers.remove(layer);
            savePrivateLayers();
        }
        if ("public".equals(layer.access)) {
            layer.type = "public";
            publicLayers.add(layer);
            savePublicLayers();
        } else {
            layer.type = "private";
            sharedPrivateLayers.add(layer);
            saveSharedPrivateLayers();
        }
        refreshLayersList();
    }

    // -------------------------------------------------------------------------
    // Layer filter (T-600)
    // -------------------------------------------------------------------------

    /**
     * "Show only" on a layer's page: edit the ArcGIS where clause that limits which of the
     * layer's features are downloaded. Apply validates first and keeps the dialog open on a
     * mistake; Clear removes the filter. Either re-downloads the layer straight away, so the map
     * shows the result of the change rather than waiting for the next refresh.
     */
    private void onLayerFilter(ArcGISLayer layer) {
        PanelDialog dialog = dialog("Show only part of " + layer.name)
                .message("Write an ArcGIS where clause with the layer's own field names. Text "
                        + "values go in single quotes. Leave it empty to show everything.");
        final EditText input = dialog.input(layer.where == null ? "" : layer.where,
                "STATUS = 'Open' AND PRIORITY >= 2");
        input.setMinLines(2);
        dialog.mainButtonIf("Apply", () -> {
            String typed = input.getText().toString();
            String problem = LayerFilter.validate(typed);
            if (problem != null) {
                input.setError(problem);
                return false;
            }
            applyLayerFilter(layer, typed);
            return true;
        });
        if (LayerFilter.isActive(layer.where)) {
            dialog.button("Show everything", () -> applyLayerFilter(layer, ""));
        }
        dialog.button("Cancel", null).show();
    }

    /** Stores a validated filter on the layer, saves it, and re-downloads the layer. */
    private void applyLayerFilter(ArcGISLayer layer, String typed) {
        String where = LayerFilter.normalize(typed);
        if (where.equals(LayerFilter.normalize(layer.where))) return;
        layer.where = where;
        // The large-layer approval was given for a different feature count. Ask again if the new
        // filter (or no filter) still leaves a layer that size.
        layer.largeDownloadAccepted = false;
        saveLayerOfSection(layer);
        refreshLayersList();
        Toast.makeText(pluginContext, where.isEmpty()
                        ? "Getting everything in " + layer.name
                        : "Getting what matches in " + layer.name,
                Toast.LENGTH_SHORT).show();
        downloadLayer(layer);
    }

    // -------------------------------------------------------------------------
    // Share a public layer with a contact
    // -------------------------------------------------------------------------

    /** Share button tapped — pick a contact, then send them this layer as an ATAK Mission
     * Package (data package). ATAK's own native "X wants to send you a file" accept/decline
     * flow handles the rest; if it doesn't import by itself, the recipient opens the received file
     * with "Open a settings file" on the Add layer page. */
    private void onLayerShare(ArcGISLayer layer) {
        List<String> uuids = Contacts.getInstance().getAllIndividualContactUuids();
        IndividualContact[] contacts = Contacts.getInstance().getIndividualContactsByUuid(uuids);

        List<Contact> targets = new ArrayList<>();
        List<String> names = new ArrayList<>();
        for (IndividualContact c : contacts) {
            if (c == null) continue;
            targets.add(c);
            names.add(c.getName());
        }
        if (targets.isEmpty()) {
            Toast.makeText(pluginContext, "No contacts to share with. They show up here when they are on your TAK server or network.",
                    Toast.LENGTH_LONG).show();
            return;
        }

        dialog("Share " + layer.name + " with")
                .choices(names.toArray(new String[0]), -1,
                        which -> sendLayerShare(layer, targets.get(which)))
                .button("Cancel", null)
                .show();
    }

    private void sendLayerShare(ArcGISLayer layer, Contact recipient) {
        DisplayConfig displayConfig = layerDisplayConfigs.get(layer.url);
        String configJson = LayerShareHelper.buildShareConfigJson(layer, displayConfig);
        if (configJson == null) {
            Toast.makeText(pluginContext, "Could not build share file", Toast.LENGTH_SHORT).show();
            return;
        }
        // Bundle this device's already-installed custom iconset(s) (see AutoIconset) alongside
        // the config JSON, so the recipient gets the actual icons in the same package instead of
        // just a usericonPath reference they may not have installed — avoids the "missing icon
        // set" prompt entirely for layers styled via the auto-iconset feature.
        List<File> iconsetZips = new ArrayList<>();
        if (displayConfig != null) {
            File iconsetsDir = new File(android.os.Environment.getExternalStorageDirectory(), "atak/iconsets");
            for (String group : displayConfig.referencedIconsetGroups()) {
                File zip = new File(iconsetsDir, group + ".zip");
                if (zip.exists()) iconsetZips.add(zip);
            }
        }
        submit(executor, () -> {
            try {
                // pluginContext.getCacheDir() doesn't resolve to a real, writable directory —
                // ATAK plugin Context objects are largely for resource resolution (assets/
                // strings/themes), not a genuine backing filesystem the way a normally-installed
                // app's Context is. The host ATAK app's context always has a real one, and
                // MissionPackageApi.Send() below already runs against that same host context.
                File dir = new File(getMapView().getContext().getCacheDir(), "featurelink_share");
                dir.mkdirs();
                String safeName = layer.name.replaceAll("[^a-zA-Z0-9 _-]", "_");
                // Deliberately NOT ".featurelink.json" — WinTAK's own Mission-Package content
                // auto-import chain tries a GRG (Gridded Reference Graphic) importer against any
                // unrecognized ".json" attachment, which throws an unhandled
                // NullReferenceException in WinTak.Common.Coords.MGRSPoint.decodeString on our
                // payload instead of just skipping it (GDAL's own probe fails gracefully first).
                // A non-geo-looking extension avoids that importer picking the file up at all.
                File file = new File(dir, safeName + ".featurelinkshare");
                try (FileWriter w = new FileWriter(file)) {
                    w.write(configJson);
                }

                // ATAK derives the on-disk filename it writes the incoming package to (under
                // .../atak/tools/datapackage/incoming/) from this manifest name — a colon (as in
                // the earlier "FeatureLink: <name>") isn't valid there (external storage is
                // FAT-based) and fails with EPERM. Reuse the already-filesystem-safe name.
                MissionPackageManifest manifest = MissionPackageApi.CreateTempManifest(
                        "FeatureLink - " + safeName, true, true, null);
                manifest.addFile(file, "FeatureLink Layer Config");
                // Iconset zip(s) ride along in the same package — ATAK's own built-in iconset
                // importer already recognizes this exact format (iconset.xml at the zip root,
                // the same shape a manual Import Manager iconset install uses), so
                // setImportInstructions below picks these up automatically too, no
                // FeatureLink-specific handling needed for them.
                for (File iconsetZip : iconsetZips) {
                    manifest.addFile(iconsetZip, "FeatureLink Iconset: " + iconsetZip.getName());
                }
                // Tells ATAK to automatically run the received file(s) through its normal import
                // system (FeatureLinkMarshal/FeatureLinkImporter, registered in
                // FeatureLinkMapComponent, plus ATAK's own iconset importer for the zip(s) above)
                // once the recipient accepts the package, instead of just extracting it and
                // leaving it for a manual "Open a settings file" pick.
                manifest.getConfiguration().setImportInstructions(true, false, null);

                boolean started = MissionPackageApi.Send(
                        getMapView().getContext(), manifest,
                        ShareSentCallback.class,
                        new Contact[]{recipient});

                String iconsetNote = iconsetZips.isEmpty() ? ""
                        : " (+ " + iconsetZips.size() + " iconset" + (iconsetZips.size() > 1 ? "s" : "") + ")";
                postToUi(() -> Toast.makeText(pluginContext,
                        started ? "Sending \"" + layer.name + "\"" + iconsetNote + " to " + recipient.getName() + "…"
                                : "Could not start send to " + recipient.getName(),
                        Toast.LENGTH_SHORT).show());
            } catch (Exception e) {
                Log.e(TAG, "sendLayerShare failed", e);
                postToUi(() -> Toast.makeText(pluginContext,
                        "Failed to share layer", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void confirmRemovePublicLayer(ArcGISLayer layer) {
        dialog("Remove " + layer.name + "?")
                .message("It goes off this device, along with its markers.")
                .mainButton("Remove", () -> {
                    publicLayers.remove(layer);
                    savePublicLayers();
                    removeLayerItems(layer);
                    layerDisplayConfigs.remove(layer.url);
                    saveDisplayConfigs();
                    refreshLayersList();
                })
                .button("Cancel", null)
                .show();
    }

    /** Takes a layer that came from the operator's account off the device's lists again. */
    private void returnToAccountList(ArcGISLayer layer) {
        String origin = layer.browseOrigin;
        boolean wasPublic = publicLayers.remove(layer);
        if (wasPublic) savePublicLayers();
        else { sharedPrivateLayers.remove(layer); saveSharedPrivateLayers(); }
        // Removing it once from the account's list must not keep it hidden now that it goes back.
        removeExcludedPrivateUrl(layer.url);
        if (privateLayers.contains(layer) || sharedWithMeLayers.contains(layer)) return;
        // Reset before re-listing so the row reads as "available to download"
        // again: no sync time, no feature count, and no share/remove buttons.
        layer.resetToBrowseState();
        layer.type = "private";
        if ("shared".equals(origin)) {
            sharedWithMeLayers.add(layer);
            saveSharedWithMeLayers();
        } else {
            privateLayers.add(layer);
            savePrivateLayers();
        }
    }

    /** Remove on a private (signed-in ArcGIS) or shared-private layer. Unlike a
     * public layer, this layer still exists in someone's ArcGIS account — there's nothing here
     * to actually delete server-side, so this just hides it from this device's list. "My
     * ArcGIS Layers" additionally remembers the exclusion so the next sign-in/"Refresh" doesn't
     * silently bring it back — a shared-private layer only ever gets (re)added by another share,
     * so it doesn't need that same tracking. */
    private void onLayerDelete(ArcGISLayer layer) {
        // The copy on this device comes first: the account can list the same address as well, and
        // taking that row out instead left the layer here, to come back at the next refresh.
        boolean isMyArcGis = !isOnDevice(layer)
                && (privateLayers.contains(layer) || sharedWithMeLayers.contains(layer));
        // A downloaded layer that came from the operator's ArcGIS account is not deleted, it is
        // "un-downloaded": the on-device copy and its markers go, and the row returns to the browse
        // list ready to download again. Only a layer with nowhere to return to is excluded.
        boolean returnsToBrowse = !isMyArcGis && layer.isFromBrowseList();
        dialog("Remove " + layer.name + "?")
                .message("It goes off this device, along with its markers. "
                        + (returnsToBrowse
                                ? "It stays in ArcGIS, and you can get it again from the list of "
                                  + "your account."
                                : isMyArcGis ? "It stays in ArcGIS." : ""))
                .mainButton("Remove", () -> {
                    if (returnsToBrowse) {
                        returnToAccountList(layer);
                    } else if (isMyArcGis && sharedWithMeLayers.remove(layer)) {
                        saveSharedWithMeLayers();
                        addExcludedPrivateUrl(layer.url);
                    } else if (isMyArcGis) {
                        privateLayers.remove(layer);
                        savePrivateLayers();
                        addExcludedPrivateUrl(layer.url);
                    } else {
                        sharedPrivateLayers.remove(layer);
                        saveSharedPrivateLayers();
                    }
                    removeLayerItems(layer);
                    layerDisplayConfigs.remove(layer.url);
                    saveDisplayConfigs();
                    refreshLayersList();
                })
                .button("Cancel", null)
                .show();
    }

    private Set<String> getExcludedPrivateUrls() {
        Set<String> out = new HashSet<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString(PREF_EXCLUDED_PRIVATE_URLS, "[]"));
            for (int i = 0; i < arr.length(); i++) out.add(arr.getString(i));
        } catch (Exception ignored) {}
        return out;
    }

    private void addExcludedPrivateUrl(String url) {
        if (url == null) return;
        Set<String> excluded = getExcludedPrivateUrls();
        excluded.add(url);
        prefs.edit().putString(PREF_EXCLUDED_PRIVATE_URLS, new JSONArray(excluded).toString()).apply();
    }

    private void removeExcludedPrivateUrl(String url) {
        Set<String> excluded = getExcludedPrivateUrls();
        if (excluded.remove(url))
            prefs.edit().putString(PREF_EXCLUDED_PRIVATE_URLS, new JSONArray(excluded).toString()).apply();
    }

    // =========================================================================
    // C-07 — SYMBOLOGY RESOLUTION (shared by the add path AND the download path)
    // =========================================================================
    //
    // THE OWNER'S FIELD DEFECT: "still not downloading individual layers with their symbology".
    //
    // Renderer fetch, AutoIconset.generate, AutoSymbology.extract and DisplayConfig.forAutoIcons
    // all used to live inside addPublicLayer(). downloadLayer() contained NONE of them and simply
    // read layerDisplayConfigs.get(layer.url). So exactly ONE of six routes onto the map produced
    // symbology — pasting a URL into "Add Layer". Browse-list download, private-layer refresh,
    // the ↻ re-download button, the recurrence tick, a visibility re-show, and an accepted
    // .featurelinkshare import all rendered default blue with no icon.
    //
    // The resolution is now this one method, called from both. The guard is a CONTENT test (does
    // the config actually carry sym / singleShapeStyle / shapeStyleByValue?) rather than a
    // truthiness test on the config object — a config that exists but carries no styling, which
    // is exactly what a shared layer or a persisted-before-C-23 config looks like, must still
    // resolve its renderer.
    // =========================================================================

    /**
     * True when {@code cfg} carries no usable styling and the layer's own renderer should be
     * resolved. Deliberately not {@code cfg == null}.
     */
    private static boolean needsSymbologyResolution(DisplayConfig cfg) {
        if (cfg == null) return true;
        boolean hasSym = cfg.sym != null;
        boolean hasShape = cfg.singleShapeStyle != null || !cfg.shapeStyleByValue.isEmpty();
        return !hasSym && !hasShape;
    }

    /**
     * Blocking. Fetches the layer's {@code drawingInfo.renderer} once, feeds it to both
     * extractors (AutoIconset handles esriPMS picture markers; AutoSymbology handles
     * esriSMS/esriSLS/esriSFS marker, stroke and fill), and returns a synthesized
     * {@link DisplayConfig} — or null when the layer genuinely has no styling to derive.
     *
     * <p>Call from a background thread. Never throws: symbology is a best-effort enhancement and
     * must never prevent the layer's features from reaching the map.
     *
     * @param token ArcGIS token for a private layer, or null. Passing it matters — the previous
     *              add-path code hardcoded {@code null} here, so a private layer's renderer fetch
     *              returned an auth error and silently produced no symbology at all.
     */
    private DisplayConfig resolveSymbology(String layerUrl, String token) {
        return resolveSymbology(layerUrl, token, null);
    }

    /**
     * @param itemId portal item ID when known, so styling applied on the item's Visualization tab
     *               can be found. See {@link ArcGISRestClient#fetchItemRenderer}.
     */
    private DisplayConfig resolveSymbology(String layerUrl, String token, String itemId) {
        JSONObject renderer = null;
        String canonicalUrl;
        try {
            canonicalUrl = AutoIconset.canonicalize(restClient.layerUrl(layerUrl, token));
        } catch (ArcGISRestClient.ArcGisException e) {
            Log.d(TAG, "resolveSymbology: " + e.getMessage());
            return null;
        }
        if (canonicalUrl == null) {
            Log.d(TAG, "resolveSymbology: not a FeatureServer/MapServer layer URL — " + layerUrl);
            return null;
        }
        try {
            JSONObject meta = restClient.fetchJson(canonicalUrl, token);
            if (meta != null) {
                JSONObject drawingInfo = meta.optJSONObject("drawingInfo");
                renderer = drawingInfo != null ? drawingInfo.optJSONObject("renderer") : null;
            }
        } catch (Exception e) {
            Log.w(TAG, "renderer fetch failed for " + layerUrl + " — layer will render unstyled", e);
            return null;
        }

        // An item-level override is what the operator actually sees in ArcGIS Online, so it wins
        // over the service's published renderer. Styling saved on the item's Visualization tab
        // never touches the service, so without this a layer styled by unique value still reports
        // a single-symbol 'simple' renderer here and renders as one repeated marker.
        if (itemId != null && !itemId.isEmpty()) {
            String portal = authManager != null ? authManager.getPortalUrl() : null;
            int subLayer = AutoIconset.layerIndexOf(canonicalUrl);
            JSONObject override = restClient.fetchItemRenderer(portal, itemId, subLayer, token);
            if (override != null) {
                Log.d(TAG, "resolveSymbology: using item-level renderer override from item "
                        + itemId + " (service renderer was '"
                        + (renderer != null ? renderer.optString("type", "?") : "absent") + "')");
                renderer = override;
            }
        }

        if (renderer == null) {
            Log.d(TAG, "resolveSymbology: layer declares no renderer — " + layerUrl);
            return null;
        }

        AutoIconset.Result iconset = null;
        try {
            iconset = AutoIconset.generate(pluginContext, restClient, canonicalUrl, null, token,
                    renderer, null, null);
        } catch (Exception e) {
            Log.w(TAG, "auto-iconset generation failed for " + layerUrl, e);
        }
        AutoSymbology.Result shapeResult = AutoSymbology.extract(renderer, null);
        boolean hasShapeStyle = shapeResult != null && !shapeResult.isEmpty();
        if (iconset == null && !hasShapeStyle) return null;

        String field = iconset != null ? iconset.field : shapeResult.field;
        String singleIconPath = iconset != null ? iconset.singleIconPath : null;
        Map<String, String> pathByValue = iconset != null ? iconset.pathByValue : null;
        if (iconset != null) {
            // Kept from the old add-path behaviour, but it now fires on EVERY route that resolves
            // symbology, not only "paste a URL" — which is the whole point of C-07.
            final AutoIconset.Result generated = iconset;
            postToUi(() -> Toast.makeText(pluginContext,
                    "Icons ready: " + generated.group + " (" + generated.iconCount + ")",
                    Toast.LENGTH_SHORT).show());
        }
        return DisplayConfig.forAutoIcons(layerUrl, field, singleIconPath, pathByValue, shapeResult);
    }

    /**
     * Resolves and installs symbology for {@code layer} if it has none yet, storing the result in
     * {@code layerDisplayConfigs}. Blocking — call from a background thread. Returns the config
     * that should be used for this download (existing or newly resolved).
     */
    private DisplayConfig ensureSymbology(ArcGISLayer layer, String token) {
        DisplayConfig existing = layerDisplayConfigs.get(layer.url);
        if (!needsSymbologyResolution(existing)) return existing;

        DisplayConfig resolved = resolveSymbology(layer.url, token, layer.itemId);
        if (resolved == null) return existing;

        Log.d(TAG, "ensureSymbology: resolved symbology for " + layer.url
                + " (sym=" + (resolved.sym != null ? resolved.sym.type : "none")
                + ", shapeByValue=" + resolved.shapeStyleByValue.size() + ")");
        postToUi(() -> {
            // Re-check on the main thread: layerDisplayConfigs is main-thread-confined.
            if (needsSymbologyResolution(layerDisplayConfigs.get(layer.url))) {
                layerDisplayConfigs.put(layer.url, resolved);
                saveDisplayConfigs();
                refreshLayersList();
            }
        });
        return resolved;
    }

    private void addPublicLayer() {
        String url = publicLayerUrlEdit.getText().toString().trim();
        if (url.isEmpty()) {
            Toast.makeText(pluginContext, "Paste a layer link first", Toast.LENGTH_SHORT).show();
            return;
        }
        // C-06/§12.7: reject cleartext before anything else touches the network.
        if (!url.toLowerCase(java.util.Locale.ROOT).startsWith("https://")) {
            Toast.makeText(pluginContext, "The link has to start with https://",
                    Toast.LENGTH_LONG).show();
            return;
        }
        // Appendix A §12.7: adding the same URL twice produced two rows keyed to one URL in
        // layerDrawing/layerDisplayConfigs, so removing one orphaned the other's markers.
        if (findLayerByUrl(url) != null) {
            Toast.makeText(pluginContext, "That layer is already added", Toast.LENGTH_SHORT).show();
            return;
        }
        addPublicLayerBtn.setEnabled(false);
        if (!submit(executor, () -> addPublicLayerWork(url))) {
            addPublicLayerBtn.setEnabled(true);
        }
    }

    /** Background half of {@link #addPublicLayer()}. */
    private void addPublicLayerWork(String url) {
        // A private layer pasted by URL needs the operator's token both to read its metadata and
        // to query it. Previously the add path always set type="public" and passed a null token,
        // so a private layer produced an ArcGIS error that nothing checked and the operator was
        // told "Downloaded: X (0 features)" (Appendix A §12.7).
        // Only send the token to the portal the operator signed in to — a pasted URL is an
        // arbitrary host until proven otherwise.
        String token = (authManager.isAuthenticated() && authManager.holdsCredentialsFor(url))
                ? authManager.getToken() : null;

        // C-08 — a FeatureServer root can expose many sublayers. Previously ensureLayerIndex()
        // hard-appended "/0", so a service with layers 0,1,2 appeared as ONE permanently-layer-0
        // row and layers 1 and 2 were unreachable. This is the literal reading of the owner's
        // "individual layers" report.
        List<ArcGISRestClient.SubLayerRef> subs = restClient.listSubLayers(url, token);
        if (subs.isEmpty()) {
            // Not a service root, or enumeration failed — fall back to the legacy behaviour
            // rather than dropping the layer.
            ArcGISLayer single = restClient.fetchLayerInfo(url, token);
            postToUi(() -> {
                addPublicLayerBtn.setEnabled(true);
                if (single == null) {
                    Toast.makeText(pluginContext,
                            "The layer did not open. Check the link and your connection, and sign "
                                    + "in if the layer is private.", Toast.LENGTH_LONG).show();
                } else {
                    commitAddedLayers(Collections.singletonList(single));
                }
            });
            return;
        }

        if (subs.size() == 1) {
            ArcGISRestClient.SubLayerRef only = subs.get(0);
            ArcGISLayer layer = restClient.fetchLayerInfo(only.url, token);
            if (layer == null) layer = new ArcGISLayer(displayName(only), only.url, "public");
            layer.url = only.url;
            layer.layerId = only.id;
            if (layer.geometryType == null || layer.geometryType.isEmpty())
                layer.geometryType = only.geometryType;
            final ArcGISLayer finalLayer = layer;
            postToUi(() -> {
                addPublicLayerBtn.setEnabled(true);
                commitAddedLayers(Collections.singletonList(finalLayer));
            });
            return;
        }

        // More than one sublayer — let the operator choose which to add.
        postToUi(() -> {
            addPublicLayerBtn.setEnabled(true);
            showSubLayerPicker(subs, token);
        });
    }

    private static String displayName(ArcGISRestClient.SubLayerRef ref) {
        return (ref.name == null || ref.name.isEmpty()) ? ("Layer " + ref.id) : ref.name;
    }

    /** C-08 — multi-select picker over a FeatureServer's sublayers. */
    private void showSubLayerPicker(List<ArcGISRestClient.SubLayerRef> subs, String token) {
        final String[] labels = new String[subs.size()];
        final boolean[] checked = new boolean[subs.size()];
        for (int i = 0; i < subs.size(); i++) {
            ArcGISRestClient.SubLayerRef r = subs.get(i);
            labels[i] = displayName(r) + " (" + r.id + ")";
            checked[i] = true;
        }
        dialog("This link has " + subs.size() + " layers")
                .message("Pick the ones to add.")
                .checks(labels, checked)
                .mainButton("Add", () -> {
                    List<ArcGISRestClient.SubLayerRef> chosen = new ArrayList<>();
                    for (int i = 0; i < subs.size(); i++) if (checked[i]) chosen.add(subs.get(i));
                    if (chosen.isEmpty()) return;
                    addPublicLayerBtn.setEnabled(false);
                    submit(executor, () -> {
                        List<ArcGISLayer> built = new ArrayList<>();
                        for (ArcGISRestClient.SubLayerRef r : chosen) {
                            ArcGISLayer l = restClient.fetchLayerInfo(r.url, token);
                            if (l == null) l = new ArcGISLayer(displayName(r), r.url, "public");
                            l.url = r.url;
                            l.layerId = r.id;
                            if (l.geometryType == null || l.geometryType.isEmpty())
                                l.geometryType = r.geometryType;
                            built.add(l);
                        }
                        postToUi(() -> {
                            addPublicLayerBtn.setEnabled(true);
                            commitAddedLayers(built);
                        });
                    });
                })
                .button("Cancel", null)
                .show();
    }

    /** Main thread. Adds the resolved layers and kicks off their downloads (which now resolve
     * symbology themselves — see {@link #downloadLayer}). */
    private void commitAddedLayers(List<ArcGISLayer> layers) {
        int added = 0;
        for (ArcGISLayer layer : layers) {
            if (findLayerByUrl(layer.url) != null) continue;
            layer.type = "public";
            publicLayers.add(layer);
            added++;
        }
        if (added == 0) {
            Toast.makeText(pluginContext, "Already added", Toast.LENGTH_SHORT).show();
            return;
        }
        savePublicLayers();
        publicLayerUrlEdit.setText("");
        hideOverlay();
        navigatePage(PAGE_LAYERS);
        for (ArcGISLayer layer : layers) downloadLayer(layer);
    }

    /** Returns the layer with this URL from any list, or null. Canonical comparison, so a
     * trailing slash or a host-case difference no longer creates a second entry
     * (Appendix A §9). */
    private ArcGISLayer findLayerByUrl(String url) {
        String canon = ArcGISLayer.canonicalUrl(url);
        for (List<ArcGISLayer> list : java.util.Arrays.asList(
                publicLayers, sharedPrivateLayers, privateLayers, sharedWithMeLayers)) {
            for (ArcGISLayer l : list) {
                if (l.canonicalUrl().equals(canon)) return l;
            }
        }
        return null;
    }

    /** As {@link #findLayerByUrl}, but only among the layers on this device, not those the account
     * lists for browsing. */
    private ArcGISLayer findOnDevice(String url) {
        String canon = ArcGISLayer.canonicalUrl(url);
        for (List<ArcGISLayer> list : java.util.Arrays.asList(publicLayers, sharedPrivateLayers)) {
            for (ArcGISLayer l : list) {
                if (l.canonicalUrl().equals(canon)) return l;
            }
        }
        return null;
    }

    /** Removes any ATAK map items (markers/shapes) previously placed on the map for this layer. */
    private void removeLayerItems(ArcGISLayer layer) {
        layerDrawing.remove(layer.url);
    }

    private void downloadLayer(ArcGISLayer layer) {
        downloadLayer(layer, executor);
    }

    /**
     * Re-downloads every layer that is actually on this device, in one pass.
     *
     * <p>Scope matches {@link #checkLayerRecurrence()} deliberately: {@code publicLayers} plus
     * {@code sharedPrivateLayers}. {@code privateLayers} and {@code sharedWithMeLayers} are the
     * "My ArcGIS Layers" and "Shared with me" <em>browse</em> lists, items the operator has never
     * opted into, so sweeping those would download the operator's entire account onto the map.
     *
     * <p>Dispatches onto the background pool rather than the interactive one (C-28), so a sweep of
     * many layers can never starve a tap the operator makes while it runs.
     */
    private void updateAllLayers() {
        if (updateAllInFlight) {
            Toast.makeText(pluginContext, "Update already running", Toast.LENGTH_SHORT).show();
            return;
        }
        final List<ArcGISLayer> targets = new ArrayList<>(publicLayers);
        targets.addAll(sharedPrivateLayers);
        if (targets.isEmpty()) {
            Toast.makeText(pluginContext, "No layers to update", Toast.LENGTH_SHORT).show();
            return;
        }

        final int total = targets.size();
        // Touched only from the main thread: DownloadOutcome is documented to fire there, and the
        // dispatch-failure path below calls the sink inline, also on the main thread.
        final int[] finished = {0};
        final int[] succeeded = {0};
        final int[] truncated = {0};
        final List<String> failures = new ArrayList<>();

        updateAllInFlight = true;
        updateAllLayersBtn.setEnabled(false);
        Toast.makeText(pluginContext,
                "Updating " + total + (total == 1 ? " layer…" : " layers…"),
                Toast.LENGTH_SHORT).show();

        final DownloadOutcome sink = (name, ok, wasTruncated, detail) -> {
            finished[0]++;
            if (ok) succeeded[0]++;
            else failures.add(name + ": " + detail);
            if (wasTruncated) truncated[0]++;
            if (finished[0] < total) return;

            updateAllInFlight = false;
            updateAllLayersBtn.setEnabled(true);
            refreshLayersList();
            reportUpdateAllResult(total, succeeded[0], truncated[0], failures);
        };

        for (ArcGISLayer layer : targets) {
            if (!downloadLayer(layer, bgExecutor, sink)) {
                // Pool refused the work (plugin shutting down). Count it here or the run never
                // reaches `total` and the button stays disabled forever.
                sink.onFinished(layer.name, false, false, "the plugin is shutting down");
            }
        }
    }

    /** Main thread. One summary for a whole {@link #updateAllLayers()} sweep. */
    private void reportUpdateAllResult(int total, int succeeded, int truncated,
            List<String> failures) {
        if (failures.isEmpty()) {
            String msg = "Updated " + succeeded + (succeeded == 1 ? " layer" : " layers");
            if (truncated > 0) msg += ", " + truncated + " incomplete";
            Toast.makeText(pluginContext, msg, Toast.LENGTH_SHORT).show();
            return;
        }
        // Anything failed gets a dialog, not a toast: a toast is ~2 s and is dropped outright when
        // the app is backgrounded, and "your map is missing a layer" is not a message to miss.
        StringBuilder body = new StringBuilder()
                .append(succeeded).append(" of ").append(total).append(" layers updated.\n");
        for (String f : failures) body.append('\n').append(f).append('\n');
        if (truncated > 0) {
            body.append('\n').append(truncated)
                    .append(truncated == 1 ? " layer has" : " layers have")
                    .append(" more features than FeatureLink can load, so the map is incomplete.");
        }
        dialog("Some layers did not update")
                .message(body.toString())
                .mainButton("OK", null)
                .show();
    }

    /**
     * Downloads a layer's features and applies them to the map.
     *
     * <p><b>C-07</b> — this method now resolves the layer's own renderer when no styling config
     * exists yet, via {@link #ensureSymbology}. That is the fix for the owner's field report:
     * previously symbology was resolved <em>only</em> in {@code addPublicLayer()}, so every other
     * route onto the map (browse-list download, refresh, ↻ re-download, recurrence tick, an
     * imported share) rendered default blue with no icon.
     *
     * <p><b>C-06</b> — uses the paginated {@code downloadLayerFeatures} and surfaces truncation
     * to the operator instead of reporting a partial download as a complete one.
     *
     * @param pool which pool to run on — the interactive pool for a user-initiated download, the
     *             background pool for an automatic recurrence refresh (C-28).
     */
    private void downloadLayer(ArcGISLayer layer, ExecutorService pool) {
        downloadLayer(layer, pool, null);
    }

    /**
     * Per-layer outcome sink for a bulk update. A single user-initiated download passes
     * {@code null} and keeps its own toast and dialog; a sweep passes a sink so N results fold
     * into one summary instead of N toasts and a stack of modal dialogs.
     *
     * <p>Always invoked on the main thread.
     */
    private interface DownloadOutcome {
        void onFinished(String layerName, boolean ok, boolean truncated, String detail);
    }

    /**
     * @param outcome null for a single download (per-layer toast and dialog), non-null for a bulk
     *                sweep (results reported to the sink, no per-layer UI)
     * @return false when the pool refused the work, so a caller counting completions is never
     *         left waiting on a task that will not run
     */
    private boolean downloadLayer(ArcGISLayer layer, ExecutorService pool,
            DownloadOutcome outcome) {
        // The token can NOT be gated on layer.type alone. commitAddedLayers() stamps every
        // manually-added layer "public" (and fetchLayerInfoChecked() hardcodes the same), so a
        // secured service pasted into Add Layer was added fine — the metadata fetch there does pass
        // the token — and then downloaded with token == null, came back 499 "Token Required", and
        // was reported to the operator as an expired session that signing in again never fixed.
        // Ask the auth manager whether the token belongs to this host instead of trusting a field
        // that no code path on the add route ever sets.
        final boolean isPrivate = "private".equals(layer.type);
        final boolean needsToken = isPrivate
                || (authManager.isAuthenticated() && authManager.holdsCredentialsFor(layer.url));
        // Snapshot the fields the background half needs, rather than reading the shared mutable
        // ArcGISLayer off-thread (Appendix A §5).
        final String layerUrl = layer.url;
        final String layerName = layer.name;
        final String layerWhere = LayerFilter.normalize(layer.where);
        final boolean largeAccepted = layer.largeDownloadAccepted;
        // Only the interactive pool carries operator-initiated single downloads; bgExecutor
        // with no outcome sink is the recurrence refresh.
        final boolean interactive = pool == executor;
        layer.lastTry = System.currentTimeMillis();

        // A private layer on a host other than the signed-in portal (typically one that arrived in
        // a shared config) gets the token only after the operator approves that host by name.
        if ("private".equals(layer.type) && authManager.needsHostApproval(layerUrl)) {
            String host = com.atakmap.android.featurelink.arcgis.TokenHostPolicy.tokenHostOf(layerUrl);
            if (outcome != null) {
                postToUi(() -> outcome.onFinished(layerName, false, false, "hosted on " + host
                        + ". Update this layer on its own page to approve sending your sign-in there."));
                return true;
            }
            if (interactive && host != null && tokenHostAsked.add(host)) {
                confirmTokenHost(layerUrl, layerName, () -> downloadLayer(layer, pool));
                return true;
            }
            Log.w(TAG, "Not sending the ArcGIS token to unapproved host " + logSafe(host)
                    + " for " + logSafe(layerName));
        }

        return submit(pool, () -> {
            try {
                // Resolved HERE, on the background thread, not before submit(). getToken() may
                // need to refresh, which is a network call: on the main thread that threw
                // NetworkOnMainThreadException, was swallowed into a null token, and the download
                // then went out unauthenticated and came back 499 "Token Required" — presented to
                // the operator as an expired session that signing in again did not fix.
                final String token = needsToken ? authManager.getToken() : null;

                if (!largeAccepted) {
                    long count = preflightFeatureCount(layerUrl, layerName, token, layerWhere);
                    if (count > LARGE_LAYER_PROMPT_THRESHOLD) {
                        holdLargeLayer(layer, layerName, count, pool, outcome, interactive);
                        return;
                    }
                }

                // One-time lazy backfill for layers added before geometryType existed, or whose
                // browse-list search result (a portal item, not layer metadata) never carried it.
                String geometryType = layer.geometryType;
                if (geometryType == null || geometryType.isEmpty()) {
                    String canonicalUrl = AutoIconset.canonicalize(
                            restClient.layerUrl(layerUrl, token));
                    if (canonicalUrl != null) {
                        try {
                            JSONObject meta = restClient.fetchJson(canonicalUrl, token);
                            if (meta != null) geometryType = meta.optString("geometryType", "");
                        } catch (Exception e) {
                            Log.w(TAG, "geometryType fetch failed for " + layerUrl, e);
                        }
                    }
                }
                final String finalGeometryType = geometryType == null ? "" : geometryType;

                // ---- C-07: the fix. Resolve symbology HERE, on the download path. ----
                final DisplayConfig displayConfig = ensureSymbology(layer, token);

                ArcGISRestClient.CotFieldMapping cotMapping =
                        (displayConfig != null && displayConfig.cotMapping != null)
                        ? new ArcGISRestClient.CotFieldMapping(
                                displayConfig.cotMapping.uidFields,
                                displayConfig.cotMapping.typeFields,
                                displayConfig.cotMapping.callsignFields,
                                displayConfig.cotMapping.remarksFields)
                        : null;

                ArcGISRestClient.DownloadResult result =
                        restClient.downloadLayerFeatures(layerUrl, token, cotMapping, layerWhere);
                Log.d(TAG, "downloadLayer: " + result.size() + " features from " + layerUrl
                        + (result.truncated ? " (TRUNCATED)" : ""));

                postToUi(() -> {
                    layer.geometryType = finalGeometryType;
                    layer.maxRecordCount = result.maxRecordCount;
                    layer.lastDownloadTruncated = result.truncated;
                    // lastSync is set HERE, inside the success branch on the main thread — not on
                    // the executor thread immediately after the network call. Previously a layer
                    // that consistently failed to apply still recorded a successful sync, so the
                    // UI's synced indicator flipped for a layer that never rendered and the
                    // recurrence check thought it was up to date (Appendix A §9).
                    layer.lastSync = System.currentTimeMillis();
                    layer.problem = "";
                    layer.cantShow = "";
                    saveLayerOfSection(layer);

                    List<List<MapItem>> drawn = new ArrayList<>(result.size());
                    for (ArcGISRestClient.DownloadedFeature f : result.features) {
                        List<MapItem> items;
                        if ("esriGeometryPolyline".equals(finalGeometryType) && !f.paths.isEmpty()) {
                            items = buildPolylineShapes(f, displayConfig);
                        } else if ("esriGeometryPolygon".equals(finalGeometryType) && !f.rings.isEmpty()) {
                            items = buildPolygonShapes(f, displayConfig);
                        } else {
                            items = Collections.singletonList(buildMarker(f, displayConfig));
                        }
                        if (!items.isEmpty()) drawn.add(items);
                    }
                    layerDrawing.replace(layer.url, layer.visible, drawn);
                    layer.onMapCount = drawn.size();
                    layer.notDrawnCount = result.skipped + result.size() - drawn.size();

                    if (outcome != null) {
                        // Bulk sweep — the caller reports once for the whole run.
                        outcome.onFinished(layerName, true, result.truncated, null);
                        refreshLayersList();
                        return;
                    }

                    StringBuilder msg = new StringBuilder(layerName).append(": ")
                            .append(ArcGISLayer.countText(result.size(), "feature"));
                    if (result.skipped > 0) msg.append(", ").append(result.skipped).append(" skipped");
                    Toast.makeText(pluginContext, msg.toString(), Toast.LENGTH_SHORT).show();
                    // A scheduled refresh stays off the map; the layer's page says it too.
                    if (result.truncated && interactive) {
                        // C-06 — never let a truncated download look like a complete one. This is
                        // a dialog, not a toast: a toast is ~2 s and is suppressed outright when
                        // the app is backgrounded, and "your map is missing data" is not a
                        // message an operator may miss.
                        dialog(layerName + " is incomplete")
                                .message("It has more features than FeatureLink can load. Only "
                                        + "the first " + result.size() + " are on the map. Use "
                                        + "Show only on the layer's page to load the part you "
                                        + "need.")
                                .mainButton("OK", null)
                                .show();
                    }
                    refreshLayersList();
                });
            } catch (Exception e) {
                Log.e(TAG, "Download failed for " + layerName, e);
                // A filter the server cannot evaluate (a misspelt field, a text value compared
                // without quotes) comes back as ArcGIS's generic "Unable to complete operation",
                // which says nothing about the filter. Point at it when one is set.
                final String detail = describeFailure(e) + (layerWhere.isEmpty() ? ""
                        : "\n\nThis layer shows only:\n" + LayerFilter.summary(layerWhere, 120)
                          + "\nThat often fails when a field name in it is not in the layer. "
                          + "Change it under Show only on the layer's page.");
                final String cantShow = e instanceof ArcGISRestClient.ArcGisException
                        ? ((ArcGISRestClient.ArcGisException) e).cantShowReason() : null;
                postToUi(() -> {
                    // One note, also when every layer fails at once without a connection.
                    boolean firstFailure = noneFailed(publicLayers) && noneFailed(sharedPrivateLayers);
                    layer.problem = detail;
                    if (outcome != null) {
                        outcome.onFinished(layerName, false, false, detail);
                        return;
                    }
                    if (!interactive) {
                        // Nobody asked for this one, so it must not cover the map. The row and
                        // the layer's page keep saying it until an update works.
                        if (firstFailure) {
                            Toast.makeText(pluginContext, layerName + " did not update",
                                    Toast.LENGTH_SHORT).show();
                        }
                        refreshLayersList();
                        return;
                    }
                    // A layer that never arrived goes back to the account's list, so it isn't
                    // tried again and again. A pasted or received layer has no such list.
                    if (layer.lastSync == 0 && layer.isFromBrowseList() && isOnDevice(layer)) {
                        returnToAccountList(layer);
                        if (cantShow != null) layer.cantShow = cantShow;
                    }
                    refreshLayersList();
                    dialog(layerName + " did not download")
                            .message(detail)
                            .mainButton("OK", null)
                            .show();
                });
            }
        });
    }

    /**
     * The layer's feature count, or -1 when the service would not say. Fails OPEN: some valid
     * services do not answer {@code returnCountOnly}, and refusing them would break working
     * layers; the download's own truncation path remains the backstop. Background thread only.
     */
    private long preflightFeatureCount(String layerUrl, String layerName, String token,
            String where) {
        try {
            return restClient.queryFeatureCount(layerUrl, token, where);
        } catch (Exception e) {
            Log.w(TAG, "Could not pre-check the feature count for " + layerName
                    + "; proceeding with the download", e);
            return -1;
        }
    }

    /**
     * Stops an over-threshold download and asks the operator instead (owner decision 4). A yes
     * is persisted on the layer and re-dispatches the download on the same pool.
     *
     * <p>A bulk sweep never prompts — it exists to fold N results into one summary rather than a
     * stack of dialogs — so the layer is reported back as needing its own download. A scheduled
     * refresh prompts once per session; a single operator-initiated download always prompts,
     * because they just asked for it and silence would read as Sync being broken.
     */
    /** Hosts already asked about this session, so one decline is not re-asked every refresh. */
    private final java.util.Set<String> tokenHostAsked =
            java.util.Collections.synchronizedSet(new java.util.HashSet<>());

    /**
     * A value from a config or URL made safe for the log: one line (CR/LF replaced), other control
     * characters dropped, and at most 200 characters.
     */
    private static String logSafe(String value) {
        if (value == null) return "null";
        String oneLine = value.replaceAll("[\\r\\n]", " ");
        oneLine = oneLine.replaceAll("\\p{Cntrl}", "");
        return oneLine.length() > 200 ? oneLine.substring(0, 200) + "..." : oneLine;
    }

    /**
     * Asks the operator, naming the host, whether their ArcGIS sign-in token may be sent to a
     * host that is not the portal they signed in to. Only an explicit "Send sign-in" records the
     * approval; anything else leaves the token off that host. {@code onApproved} runs on the UI
     * thread after approval.
     */
    private void confirmTokenHost(String url, String label, Runnable onApproved) {
        final String host = com.atakmap.android.featurelink.arcgis.TokenHostPolicy.tokenHostOf(url);
        if (host == null) return;
        final String portalHost = String.valueOf(
                com.atakmap.android.featurelink.arcgis.TokenHostPolicy.hostOf(authManager.getPortalUrl()));
        postToUi(() -> {
            String message = "\"" + label + "\" is hosted on:\n    " + host + "\n\n"
                    + "That is not the ArcGIS portal you signed in to (" + portalHost + ").\n\n"
                    + "Allowing this sends your ArcGIS sign-in token to " + host + " with every "
                    + "request for this and any other layer on that host. Only allow it if you "
                    + "trust " + host + ".\n\n"
                    + "Send your ArcGIS sign-in to " + host + "?";
            dialog("Send ArcGIS sign-in to another host?")
                    .message(message)
                    .mustAnswer()
                    .mainButton("Send sign-in", () -> {
                        authManager.approveTokenHost(url);
                        Log.i(TAG, "Operator approved sending the ArcGIS token to " + logSafe(host));
                        if (onApproved != null) onApproved.run();
                    })
                    .button("Don't send", () -> {
                        Log.i(TAG, "Operator declined sending the ArcGIS token to " + logSafe(host));
                        Toast.makeText(pluginContext, "Your ArcGIS sign-in will not be sent to "
                                + host, Toast.LENGTH_LONG).show();
                    })
                    .show();
        });
    }

    private void holdLargeLayer(ArcGISLayer layer, String layerName, long count,
            ExecutorService pool, DownloadOutcome outcome, boolean interactive) {
        final String countText = String.format(java.util.Locale.ROOT, "%,d", count);
        if (outcome != null) {
            postToUi(() -> outcome.onFinished(layerName, false, false, countText
                    + " features. Update this layer on its own page to approve its size."));
            return;
        }
        boolean firstAsk = largeLayerAsked.add(layer.canonicalUrl());
        if (!interactive && !firstAsk) return;   // declined earlier this session; stay quiet

        final boolean overCap = count > ArcGISRestClient.MAX_TOTAL_FEATURES;
        postToUi(() -> {
            String message = "\"" + layerName + "\" contains " + countText + " features.\n\n"
                    + "Each one is plotted as a separate map item, so a layer this size will take "
                    + "a while to sync and may slow the map down."
                    + (overCap
                        ? "\n\nOnly the first " + String.format(java.util.Locale.ROOT, "%,d",
                                ArcGISRestClient.MAX_TOTAL_FEATURES) + " will be loaded."
                        : "")
                    + "\n\n" + (interactive
                        ? "Download it anyway?"
                        : "This layer is due for its scheduled refresh. Download it now?")
                    + "\n\nYes is remembered for this layer.";
            dialog("Large layer")
                    .message(message)
                    .mainButton("Download", () -> {
                        layer.largeDownloadAccepted = true;
                        saveLayerOfSection(layer);
                        downloadLayer(layer, pool);
                    })
                    // T-600: a filter is the real answer to a layer this size, so offer it here.
                    .button("Show only part", () -> onLayerFilter(layer))
                    .button("Cancel", () -> {
                        Log.i(TAG, "Operator declined the " + count + "-feature download of "
                                + layerName);
                        Toast.makeText(pluginContext, "Sync of " + layerName + " cancelled",
                                Toast.LENGTH_SHORT).show();
                    })
                    .show();
        });
    }

    /**
     * Turns a failure into something an operator can act on. The plugin previously collapsed a
     * malformed URL, a network failure, a 404, a non-FeatureServer URL, an auth failure and an
     * ArcGIS error body into one unactionable "Could not load layer from URL" (Appendix A §8).
     */
    private String describeFailure(Exception e) {
        if (e instanceof ArcGISRestClient.ArcGisException) {
            ArcGISRestClient.ArcGisException ae = (ArcGISRestClient.ArcGisException) e;
            if (ae.isAuthFailure()) {
                // The server is the authority on token validity; our expiry clock is only an
                // estimate from expires_in. A 498/499 means that estimate is wrong, so drop the
                // cached token and let the next call refresh silently. Without this the plugin
                // kept presenting the same rejected token until its own clock caught up, which
                // is what made the session appear to log itself out repeatedly.
                if (authManager != null) authManager.invalidateAccessToken();
                return "Your ArcGIS session is no longer valid (error " + ae.code + "). "
                        + "Sign out and in again on the account page.";
            }
            if (ae.cantShowReason() != null) return ae.cantShowReason();
            if (ae.code == ArcGISRestClient.ArcGisException.NO_ANSWER) return ae.getMessage();
            return "ArcGIS reported: " + ae.getMessage()
                    + (ae.code > 0 ? " (error " + ae.code + ")" : "");
        }
        if (e instanceof java.net.UnknownHostException) {
            return "The server could not be reached. Check the address and your network.";
        }
        if (e instanceof java.net.SocketTimeoutException) {
            return "The server did not respond in time. The link may be too slow or the layer "
                    + "too large.";
        }
        if (e instanceof javax.net.ssl.SSLException) {
            return "The secure connection could not be established.";
        }
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.getClass().getSimpleName() : m;
    }

    /** Builds a point marker for one downloaded feature — the original per-feature styling
     * logic, unchanged, just extracted so downloadLayer() can dispatch by geometry type. */
    private Marker buildMarker(ArcGISRestClient.DownloadedFeature f, DisplayConfig displayConfig) {
        GeoPoint gp = Double.isNaN(f.hae)
                ? new GeoPoint(f.lat, f.lon)
                : new GeoPoint(f.lat, f.lon, f.hae);
        Marker m = new Marker(gp, f.uid);
        m.setType(f.cotType);

        if (displayConfig != null) {
            // Apply custom iconset icon (sym type "ic", or "adv" per-value icon)
            String iconsetPath = displayConfig.resolveIconsetPath(f.attributes);
            if (iconsetPath != null) {
                m.setMetaString(com.atakmap.android.icons.UserIcon.IconsetPath, iconsetPath);
            }

            // Marker color also tints custom icon bitmaps — a colored fill only makes sense for
            // shape symbology. When an icon actually applies, force white (no tint) so the icon
            // shows its own real colors.
            int color = iconsetPath != null ? Color.WHITE : displayConfig.resolveColor(f.attributes);
            m.setColor(color);

            String label = displayConfig.resolveLabel(f.attributes, f.callsign);
            m.setMetaString("callsign", label);
            m.setTitle(label);

            String popupRemarks = displayConfig.buildRemarks(f.attributes);
            String remarks = popupRemarks.isEmpty() ? f.remarks
                    : (f.remarks.isEmpty() ? popupRemarks : popupRemarks + "\n" + f.remarks);
            if (!remarks.isEmpty()) m.setMetaString("remarks", remarks);
        } else {
            m.setMetaString("callsign", f.callsign);
            m.setTitle(f.callsign);
            if (!f.remarks.isEmpty()) m.setMetaString("remarks", f.remarks);
        }

        m.setMetaBoolean("readiness", true);
        return m;
    }

    /** Maps a DisplayConfig.ShapeStyle.strokeDash string ("solid"/"dash"/"dot") to the ATAK
     * Polyline BASIC_LINE_STYLE_* constant, defaulting to solid. */
    private static int basicLineStyleFrom(String dash) {
        if ("dash".equals(dash)) return Polyline.BASIC_LINE_STYLE_DASHED;
        if ("dot".equals(dash))  return Polyline.BASIC_LINE_STYLE_DOTTED;
        return Polyline.BASIC_LINE_STYLE_SOLID;
    }

    /** Converts one [lon,lat] vertex list into a GeoPoint[] (ATAK's GeoPoint is lat,lon order). */
    private static GeoPoint[] toGeoPoints(List<double[]> vertices) {
        GeoPoint[] points = new GeoPoint[vertices.size()];
        for (int i = 0; i < vertices.size(); i++) {
            double[] v = vertices.get(i);
            points[i] = new GeoPoint(v[1], v[0]);
        }
        return points;
    }

    /** Applies the same title/callsign/remarks/readiness metadata buildMarker() applies, shared
     * by the shape builders below (stroke/fill styling is set separately by each caller, since
     * points/lines/polygons resolve style differently). */
    private void applyFeatureMeta(MapItem item, ArcGISRestClient.DownloadedFeature f,
            DisplayConfig displayConfig) {
        item.setType(f.cotType);
        String label = displayConfig != null
                ? displayConfig.resolveLabel(f.attributes, f.callsign) : f.callsign;
        item.setMetaString("callsign", label);
        item.setTitle(label);
        String remarks;
        if (displayConfig != null) {
            String popupRemarks = displayConfig.buildRemarks(f.attributes);
            remarks = popupRemarks.isEmpty() ? f.remarks
                    : (f.remarks.isEmpty() ? popupRemarks : popupRemarks + "\n" + f.remarks);
        } else {
            remarks = f.remarks;
        }
        if (!remarks.isEmpty()) item.setMetaString("remarks", remarks);
        item.setMetaBoolean("readiness", true);
    }

    /** One ATAK Polyline shape per path — a multi-part ArcGIS polyline feature becomes N sibling
     * shapes sharing a "{uid}-p{i}" sub-UID scheme, since ATAK's Polyline is single-part. Stroke
     * styling comes from the layer's DisplayConfig.resolveShapeStyle() (esriSLS), falling back to
     * ATAK's default blue/solid/2px when no style resolves (e.g. no renderer symbology found). */
    private List<MapItem> buildPolylineShapes(ArcGISRestClient.DownloadedFeature f,
            DisplayConfig displayConfig) {
        List<MapItem> shapes = new ArrayList<>();
        DisplayConfig.ShapeStyle style = displayConfig != null
                ? displayConfig.resolveShapeStyle(f.attributes) : null;
        int strokeColor = style != null ? style.strokeColor : Color.BLUE;
        float strokeWeight = style != null ? style.strokeWidthPx : 2f;
        int lineStyle = basicLineStyleFrom(style != null ? style.strokeDash : "solid");

        for (int i = 0; i < f.paths.size(); i++) {
            List<double[]> path = f.paths.get(i);
            if (path.size() < 2) continue;
            String uid = f.paths.size() > 1 ? f.uid + "-p" + i : f.uid;
            Polyline line = new Polyline(uid);
            line.setPoints(toGeoPoints(path));
            line.setStyle(Polyline.STYLE_STROKE_MASK);
            line.setStrokeColor(strokeColor);
            line.setStrokeWeight(strokeWeight);
            line.setBasicLineStyle(lineStyle);
            applyFeatureMeta(line, f, displayConfig);
            shapes.add(line);
        }
        return shapes;
    }

    /** One ATAK Polyline shape (closed + filled) for a polygon feature's outer ring. ATAK's
     * Polyline has no native multi-ring/hole support (its backing point list is a single flat
     * ring, confirmed against the ATAK 5.7 SDK), so a polygon with holes renders solid rather
     * than silently dropping the whole feature — holes beyond the first ring are simply not
     * rendered. Fill/stroke styling comes from the layer's DisplayConfig.resolveShapeStyle()
     * (esriSFS/esriSLS), falling back to ATAK's default blue/solid/2px stroke with no fill. */
    private List<MapItem> buildPolygonShapes(ArcGISRestClient.DownloadedFeature f,
            DisplayConfig displayConfig) {
        List<MapItem> shapes = new ArrayList<>();
        List<double[]> outerRing = f.rings.get(0);
        if (outerRing.size() < 3) return shapes;
        if (f.rings.size() > 1) {
            Log.d(TAG, "buildPolygonShapes: " + f.uid + " has " + (f.rings.size() - 1)
                    + " hole ring(s) — not rendered (outer ring only)");
        }

        DisplayConfig.ShapeStyle style = displayConfig != null
                ? displayConfig.resolveShapeStyle(f.attributes) : null;
        int strokeColor = style != null ? style.strokeColor : Color.BLUE;
        float strokeWeight = style != null ? style.strokeWidthPx : 2f;
        int lineStyle = basicLineStyleFrom(style != null ? style.strokeDash : "solid");
        boolean filled = style != null && !"none".equals(style.fillStyle);

        Polyline poly = new Polyline(f.uid);
        poly.setPoints(toGeoPoints(outerRing));
        int styleMask = Polyline.STYLE_CLOSED_MASK | Polyline.STYLE_STROKE_MASK
                | (filled ? Polyline.STYLE_FILLED_MASK : 0);
        poly.setStyle(styleMask);
        poly.setStrokeColor(strokeColor);
        poly.setStrokeWeight(strokeWeight);
        poly.setBasicLineStyle(lineStyle);
        if (filled) poly.setFillColor(style.fillColor);
        applyFeatureMeta(poly, f, displayConfig);
        shapes.add(poly);
        return shapes;
    }

    // -------------------------------------------------------------------------
    // PLI layer management
    // -------------------------------------------------------------------------

    private void createPliLayer() {
        String username = authManager.getUsername();
        String portal   = prefs.getString(PREF_PORTAL_URL, "https://www.arcgis.com");
        if (username == null || !authManager.isAuthenticated()) return;

        String layerName = teamNameEdit.getText().toString().trim();
        teamActionBtn.setEnabled(false);
        teamStatusText.setText("Making the team's layer in ArcGIS. This can take a minute.");

        // C-28 — createPliFeatureService blocks up to 60 s polling the async publish job. On the
        // old shared 2-thread pool that single call starved every other network action in the
        // plugin. It runs on the background pool now.
        submit(bgExecutor, () -> {
            // Off the UI thread — a refresh here is a network call.
            final String token = authManager.getToken();
            if (token == null) {
                postToUi(() -> {
                    teamActionBtn.setEnabled(true);
                    teamStatusText.setText("Sign in to ArcGIS first.");
                });
                return;
            }
            String serviceUrl = restClient.createPliFeatureService(
                    portal, username, token, layerName.isEmpty() ? null : layerName);
            postToUi(() -> {
                teamActionBtn.setEnabled(true);
                if (serviceUrl != null) {
                    setPliLayerUrl(serviceUrl);
                    showTeamJoined("Team started. Tap Show code to invite others.");
                } else {
                    teamStatusText.setText("ArcGIS did not make the layer. Check your connection, "
                            + "and that your account may publish layers. Then try again.");
                }
            });
        });
    }

    private void joinPliLayer() {
        String url = teamLinkEdit.getText().toString().trim();
        if (url.isEmpty()) {
            Toast.makeText(pluginContext, "Paste the team's link first", Toast.LENGTH_SHORT).show();
            return;
        }
        setPliLayerUrl(url);
        showTeamJoined("Team set to " + teamName());
    }

    // -------------------------------------------------------------------------
    // QR code: share PLI config
    // -------------------------------------------------------------------------

    private void showQrCodeDialog() {
        String portal    = prefs.getString(PREF_PORTAL_URL, "https://www.arcgis.com");
        String layerName = teamName();
        final String url = pliLayerUrl;

        submit(executor, () -> {
            try {
                String json = QrHelper.buildPliPayload(portal, url, layerName);
                Bitmap qr   = QrHelper.generateBitmap(json, 512);
                postToUi(() -> displayQrDialog(qr, json, "Invite to " + layerName,
                        "They open My position and scan it."));
            } catch (Exception e) {
                Log.e(TAG, "QR generation failed", e);
                postToUi(() -> Toast.makeText(pluginContext,
                        "The code could not be made", Toast.LENGTH_SHORT).show());
            }
        });
    }

    private void displayQrDialog(Bitmap qr, String rawJson, String title, String message) {
        dialog(title)
                .message(message)
                .code(qr, "Code to scan")
                .mainButton("Close", null)
                .button("Copy as text", () -> copyToClipboard(rawJson))
                .show();
    }

    private void copyToClipboard(String text) {
        ClipboardManager cm = (ClipboardManager)
                pluginContext.getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) {
            cm.setPrimaryClip(ClipData.newPlainText("FeatureLink Config", text));
            Toast.makeText(pluginContext, "Copied", Toast.LENGTH_SHORT).show();
        }
    }

    // -------------------------------------------------------------------------
    // QR code: scan
    // -------------------------------------------------------------------------

    private void startPliUrlQrScan() {
        QrScanDialog dialog = new QrScanDialog(getMapView().getContext(), pluginContext, payload -> {
            postToUi(() -> {
                String url = null;
                JSONObject config = QrHelper.parse(payload);
                if (config != null) {
                    url = config.optString(QrHelper.URL, "");
                } else if (payload.trim().startsWith("http")) {
                    url = payload.trim();
                }
                if (url != null && !url.isEmpty()) {
                    teamLinkEdit.setText(url);
                } else {
                    Toast.makeText(pluginContext, "There is no layer link in that code",
                            Toast.LENGTH_SHORT).show();
                }
            });
        });
        dialog.show();
    }

    private void startQrScan() {
        QrScanDialog dialog = new QrScanDialog(getMapView().getContext(), pluginContext, payload -> {
            // Mode 4 — "Saved Dataset Link": a bare URL, not JSON. Fetch it and treat the
            // response body as the real (Mode 1/2/3) config payload.
            if (QrHelper.isSavedDatasetLink(payload)) {
                resolveSavedDatasetLink(payload.trim());
                return;
            }
            postToUi(() -> {
                // Close the Add Layer overlay (if that's what triggered this scan) — the
                // apply* handlers below navigate to whichever page the result belongs on.
                hideOverlay();
                applyScannedPayload(payload);
            });
        });
        dialog.show();
    }

    /** Fetches a Mode 4 link's response body and applies it as a normal scanned payload. */
    private void resolveSavedDatasetLink(String url) {
        submit(executor, () -> {
            String body;
            try {
                body = QrHelper.fetchSavedDatasetLink(url);
            } catch (Exception e) {
                Log.e(TAG, "Failed to fetch saved dataset link: " + url, e);
                body = null;
            }
            final String fetched = body;
            postToUi(() -> {
                hideOverlay();
                if (fetched == null || fetched.isEmpty()) {
                    Toast.makeText(pluginContext, "The settings behind that code did not open. Check your connection.",
                            Toast.LENGTH_SHORT).show();
                    return;
                }
                applyScannedPayload(fetched);
            });
        });
    }

    /** Parses a scanned (or fetched) payload as Mode 1/2/3 display config or an operational QR. */
    private void applyScannedPayload(String payload) {
        Log.d(TAG, "applyScannedPayload: payload=" + payload);
        // Mode 1/2/3 display config takes priority over operational (credentials/PLI/layer) QR
        DisplayConfig displayConfig = QrHelper.parseDisplayConfig(payload);
        Log.d(TAG, "applyScannedPayload: parseDisplayConfig -> " + (displayConfig == null ? "null"
                : ("url='" + displayConfig.url + "' sym=" + (displayConfig.sym != null) + " lbl=" + (displayConfig.lbl != null) + " popup=" + (displayConfig.popup != null))));
        if (displayConfig != null) {
            applyScannedDisplayConfig(displayConfig);
            return;
        }
        JSONObject config = QrHelper.parse(payload);
        if (config != null) applyScannedConfig(config);
        else Toast.makeText(pluginContext,
                "That is not a FeatureLink code or settings file", Toast.LENGTH_SHORT).show();
    }

    /** Iconset UIDs this config references that this device's UserIconDatabase doesn't have —
     * checked before actually applying a display config so a missing custom iconset doesn't
     * silently fall back to default markers with no explanation. */
    private Set<String> getMissingIconsetUids(DisplayConfig config) {
        Set<String> referenced = config.referencedIconsetUids();
        if (referenced.isEmpty()) return referenced;
        Set<String> missing = new HashSet<>();
        com.atakmap.android.icons.UserIconDatabase db =
                com.atakmap.android.icons.UserIconDatabase.instance(getMapView().getContext());
        for (String uid : referenced) {
            if (db.getIconSet(uid, false, false) == null) missing.add(uid);
        }
        return missing;
    }

    private void applyScannedDisplayConfig(DisplayConfig config) {
        Set<String> missing = getMissingIconsetUids(config);
        if (missing.isEmpty()) {
            applyDisplayConfigNow(config);
            return;
        }

        // Missing custom iconset(s). If we know the source layer URL, regenerate them on-device
        // (AUTO-ICONSET-SPEC.md / Phase A) instead of prompting: the federated generator reproduces
        // the identical UID/group/filenames the config references, so the "missing" set becomes
        // present locally with no server and no dialog. The zip is written to atak/iconsets/ and
        // ATAK imports it asynchronously (ADD_ICONSET), so we proceed to apply — any briefly
        // unmatched markers self-correct once the import lands (spec §0).
        //
        // cfg.rendererOverride, when present, means TAK Portal built this config's icon symbology
        // from a Web Map's per-layer style override, not cfg.url's own default renderer (§2.3) —
        // re-deriving from the bare URL here would extract from a DIFFERENT renderer and compute
        // a non-matching uid/group, so the exact renderer/uid/group TAK Portal already computed
        // are passed through instead of letting generate() re-derive anything.
        if (config.url != null && !config.url.isEmpty()) {
            Toast.makeText(pluginContext, "Fetching icons for this layer…", Toast.LENGTH_SHORT).show();
            final DisplayConfig cfg = config;
            final String token = config.isPrivate ? authManager.getToken() : null;
            final JSONObject rendererOverride = cfg.rendererOverride != null
                    ? cfg.rendererOverride.optJSONObject("renderer") : null;
            final String uidOverride = (cfg.rendererOverride != null && cfg.rendererOverride.has("uid"))
                    ? cfg.rendererOverride.optString("uid") : null;
            final String groupOverride = (cfg.rendererOverride != null && cfg.rendererOverride.has("group"))
                    ? cfg.rendererOverride.optString("group") : null;
            submit(executor, () -> {
                try {
                    AutoIconset.generate(pluginContext, restClient, cfg.url, null, token,
                            rendererOverride, uidOverride, groupOverride);
                } catch (Exception e) {
                    Log.w(TAG, "regenerate missing iconset failed for " + cfg.url, e);
                }
                postToUi(() -> applyDisplayConfigNow(cfg));
            });
            return;
        }

        // No source layer to regenerate from (e.g. a display-only v:1 config with no url) — this is
        // the documented offline limitation (spec §10). Warn and let the operator decide.
        showMissingIconsetDialog(config, missing);
    }

    /** The pre-existing "can't fix it automatically" prompt — now only the fallback when there's
     * no source layer URL to regenerate the missing iconset(s) from (spec §10). */
    private void showMissingIconsetDialog(DisplayConfig config, Set<String> missing) {
        dialog("Icons are missing")
                .message("This layer uses " + ArcGISLayer.countText(missing.size(), "icon set")
                        + " this device does not have:\n\n" + joinLines(missing)
                        + "\n\nYou can go on with ATAK's own markers, or stop and import the "
                        + "icons first (Import Manager in ATAK).")
                .mainButton("Go on", () -> applyDisplayConfigNow(config))
                .button("Stop", null)
                .show();
    }

    private void applyDisplayConfigNow(DisplayConfig config) {
        if (config.url != null && !config.url.isEmpty()) {
            Log.d(TAG, "applyScannedDisplayConfig: url branch, url=" + config.url);
            // v:2 — store the config, load the layer, and download with styling applied
            layerDisplayConfigs.put(config.url, config);
            saveDisplayConfigs();
            submit(executor, () -> {
                ArcGISLayer layer = restClient.fetchLayerInfo(config.url);
                Log.d(TAG, "applyScannedDisplayConfig: fetchLayerInfo -> " + (layer == null ? "null" : ("name=" + layer.name + " url=" + layer.url)));
                postToUi(() -> {
                    if (layer == null) {
                        Toast.makeText(pluginContext, "The layer did not open. Check your connection, and sign in if it is private.",
                                Toast.LENGTH_LONG).show();
                        return;
                    }
                    if (!config.name.isEmpty()) layer.name = config.name;
                    // config.isPrivate means this came from sharing a "My ArcGIS Layers" layer —
                    // it needs the recipient's own ArcGIS access (e.g. group membership) to
                    // actually download, so it lands in "Private Layers" rather than "Public
                    // Layers". Sharing it doesn't grant that access, just the layer reference.
                    layer.type = config.isPrivate ? "private" : "public";
                    // A layer already on the device keeps its one entry and gets the new symbols.
                    ArcGISLayer onDevice = findOnDevice(config.url);
                    boolean alreadyAdded = onDevice != null;
                    if (alreadyAdded && !onDevice.url.equals(config.url)) {
                        layerDisplayConfigs.remove(config.url);
                        layerDisplayConfigs.put(onDevice.url, config);
                        saveDisplayConfigs();
                    }
                    Log.d(TAG, "applyScannedDisplayConfig: alreadyAdded=" + alreadyAdded
                            + " publicLayers.size=" + publicLayers.size() + " lookup(displayConfig present)=" + (layerDisplayConfigs.get(layer.url) != null));
                    if (!alreadyAdded) {
                        // TAK Portal's recommended refresh interval is only ever the *initial*
                        // value for a layer new to this device — once added, the interval lives
                        // in this device's own SharedPreferences (see setRefresh()) and re-scanning this same config never touches it again.
                        layer.recurrenceInterval = config.freqInterval;
                        layer.recurrenceUnit     = config.freqUnit;
                        if (config.isPrivate) {
                            sharedPrivateLayers.add(layer);
                            saveSharedPrivateLayers();
                        } else {
                            publicLayers.add(layer);
                            savePublicLayers();
                        }
                    }
                    navigatePage(PAGE_LAYERS);
                    downloadLayer(alreadyAdded ? onDevice : layer);
                    Toast.makeText(pluginContext, alreadyAdded
                            ? onDevice.name + " was already added. It has the new symbols now."
                            : "Layer added: " + layer.name, Toast.LENGTH_SHORT).show();
                });
            });
        } else {
            Log.d(TAG, "applyScannedDisplayConfig: else branch (no url) — display-only, needs existing layer");
            // v:1 display-only — apply to an existing layer chosen by the user
            List<ArcGISLayer> all = new ArrayList<>();
            all.addAll(publicLayers);
            all.addAll(privateLayers);
            all.addAll(sharedPrivateLayers);
            if (all.isEmpty()) {
                Toast.makeText(pluginContext,
                        "These are symbols without a layer. Add the layer first, then scan again.",
                        Toast.LENGTH_LONG).show();
                return;
            }
            String[] names = new String[all.size()];
            for (int i = 0; i < all.size(); i++) names[i] = all.get(i).name;
            dialog("Use these symbols on which layer?")
                    .choices(names, -1, which -> {
                        ArcGISLayer layer = all.get(which);
                        layerDisplayConfigs.put(layer.url, config);
                        saveDisplayConfigs();
                        downloadLayer(layer);
                    })
                    .button("Cancel", null)
                    .show();
        }
    }

    private void applyScannedConfig(JSONObject config) {
        switch (config.optString(QrHelper.TYPE, "")) {
            case QrHelper.TYPE_CREDENTIALS:
                applyScannedCredentials(config);
                break;
            case QrHelper.TYPE_PLI_ENDPOINT:
                applyScannedPliEndpoint(config);
                break;
            case QrHelper.TYPE_LAYER_CONFIG:
                applyScannedLayerConfig(config);
                break;
            default: // TYPE_PLI_CONFIG or unrecognised with creds — treat as full bundle
                applyScannedPliConfig(config);
                break;
        }
    }

    private void applyScannedCredentials(JSONObject config) {
        showAccountPage();
        Toast.makeText(pluginContext, authManager.isAuthenticated()
                        ? "You are already signed in" : "Tap Sign in to continue",
                Toast.LENGTH_LONG).show();
    }

    private void applyScannedPliEndpoint(JSONObject config) {
        String url = config.optString(QrHelper.URL, "");
        if (url.isEmpty()) return;

        setPliLayerUrl(url);
        if (authManager.needsHostApproval(url)) {
            confirmTokenHost(url, "My position", null);
        }
        showTeamJoined("Team set to " + teamName());
    }

    private void applyScannedPliConfig(JSONObject config) {
        String url = config.optString(QrHelper.URL, "");

        if (!url.isEmpty()) {
            setPliLayerUrl(url);
            if (authManager.needsHostApproval(url)) {
                confirmTokenHost(url, "My position", null);
            }
        }

        // Without a sign-in the position page asks for one, so the operator lands on it either way.
        showTeamJoined(authManager.isAuthenticated() ? "Team set to " + teamName()
                : "Team set to " + teamName() + ". Sign in to send your position.");
    }

    private void applyScannedLayerConfig(JSONObject config) {
        String url       = config.optString(QrHelper.URL,  "");
        String name      = config.optString(QrHelper.NAME, url);
        boolean isPrivate = config.optBoolean(QrHelper.IS_PRIVATE, false);

        if (isPrivate && !authManager.isAuthenticated()) {
            Toast.makeText(pluginContext, "That layer is private. Sign in to ArcGIS first, then scan again.",
                    Toast.LENGTH_LONG).show();
            return;
        }

        addPublicLayerBtn.setEnabled(false);
        submit(executor, () -> {
            // Same defect as the Add Layer path: a scanned secured layer needs the token for its
            // metadata too, or the name lookup fails and the operator is told the QR is bad.
            // Safe to resolve here — this lambda already runs on the executor, not the main thread.
            String metaToken = (authManager.isAuthenticated() && authManager.holdsCredentialsFor(url))
                    ? authManager.getToken() : null;
            ArcGISLayer layer = restClient.fetchLayerInfo(url, metaToken);
            postToUi(() -> {
                addPublicLayerBtn.setEnabled(true);
                if (layer != null && findOnDevice(layer.url) != null) {
                    navigatePage(PAGE_LAYERS);
                    Toast.makeText(pluginContext, "That layer is already added",
                            Toast.LENGTH_SHORT).show();
                } else if (layer != null) {
                    if (!name.isEmpty()) layer.name = name;
                    layer.type = isPrivate ? "private" : "public";
                    if (isPrivate) {
                        // On the device, not in the account's list, where the next fetch drops it.
                        sharedPrivateLayers.add(layer);
                        saveSharedPrivateLayers();
                    } else {
                        publicLayers.add(layer);
                        savePublicLayers();
                    }
                    navigatePage(PAGE_LAYERS);
                    downloadLayer(layer);
                    Toast.makeText(pluginContext, "Layer added: " + layer.name,
                            Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(pluginContext, "The layer in that code did not open",
                            Toast.LENGTH_SHORT).show();
                }
            });
        });
    }

    /** Opens a system file picker for a FeatureLink config JSON — either a manually-saved
     * display config, or (see sendLayerShare()) a layer someone shared with you via ATAK
     * Mission Package, once you've accepted the incoming file transfer. */
    private void showPrefFileDialog() {
        Intent fileBrowser = new Intent(Intent.ACTION_GET_CONTENT);
        fileBrowser.setType("*/*");
        fileBrowser.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            Context ctx = getMapView().getContext();
            if (ctx instanceof Activity) {
                ((Activity) ctx).startActivityForResult(
                        Intent.createChooser(fileBrowser, "Pick a FeatureLink settings file"),
                        PREF_FILE_PICK_REQUEST_CODE);
            } else {
                ctx.startActivity(Intent.createChooser(fileBrowser, "Pick a FeatureLink settings file"));
            }
        } catch (Exception e) {
            Log.e(TAG, "showPrefFileDialog failed to launch picker", e);
            Toast.makeText(pluginContext, "This device has no app to pick a file with", Toast.LENGTH_LONG).show();
        }
    }

    /** ATAK re-broadcasts any plugin-launched startActivityForResult() outcome via this action
     * (extras: "requestCode", "resultCode", "data") rather than a normal onActivityResult()
     * override — see the SDK's HelloWorldDropDownReceiver sample for the same pattern. */
    private void registerPrefFileResultReceiver() {
        prefFileResultReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent.getIntExtra("requestCode", -1) != PREF_FILE_PICK_REQUEST_CODE) return;
                if (intent.getIntExtra("resultCode", Activity.RESULT_CANCELED) != Activity.RESULT_OK) return;
                Intent data = intent.getParcelableExtra("data");
                Uri uri = data != null ? data.getData() : null;
                if (uri != null) handlePrefFileSelected(uri);
            }
        };
        AtakBroadcast.getInstance().registerReceiver(prefFileResultReceiver,
                new AtakBroadcast.DocumentedIntentFilter("com.atakmap.android.ACTIVITY_FINISHED"));
    }

    private void handlePrefFileSelected(Uri uri) {
        submit(executor, () -> {
            String content;
            try {
                content = readUriAsString(uri);
            } catch (Exception e) {
                Log.e(TAG, "Failed to read selected pref file: " + uri, e);
                postToUi(() -> Toast.makeText(pluginContext,
                        "That file could not be read", Toast.LENGTH_SHORT).show());
                return;
            }
            postToUi(() -> {
                hideOverlay();
                applyScannedPayload(content);
            });
        });
    }

    private String readUriAsString(Uri uri) throws java.io.IOException {
        try (java.io.InputStream is = pluginContext.getContentResolver().openInputStream(uri)) {
            if (is == null) throw new java.io.IOException("could not open " + uri);
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = is.read(chunk)) != -1) buf.write(chunk, 0, n);
            return buf.toString("UTF-8");
        }
    }

    /** Called by FeatureLinkImporter.importData() — ATAK's import system invokes this off the
     * main thread when an accepted Mission Package's contents matched FeatureLinkMarshal (see
     * sendLayerShare()'s ImportInstructions). Reads the file synchronously (cheap, already off
     * the main thread) and hands the actual apply — network calls, UI — to the main thread,
     * same as the manual "Open a settings file" path (handlePrefFileSelected) already does. Returns
     * whether the file was at least readable; the apply itself is fire-and-forget from here,
     * identical to how handlePrefFileSelected's caller never waits on the result either. */
    boolean importFeatureLinkShareUri(Uri uri) {
        String content;
        try {
            content = readUriAsString(uri);
        } catch (Exception e) {
            Log.e(TAG, "Failed to read incoming FeatureLink share: " + uri, e);
            return false;
        }
        if (content.trim().isEmpty()) return false;
        postToUi(() -> {
            hideOverlay();
            applyScannedPayload(content);
        });
        return true;
    }

    // -------------------------------------------------------------------------
    // PLI auto-send
    // -------------------------------------------------------------------------

    /** Points PLI sends at a (possibly new/different) layer — clears the remembered objectId
     * so the first send after this goes back to add-then-remember-id instead of trying to
     * update an id that belongs to whatever layer was previously joined. */
    private void setPliLayerUrl(String url) {
        pliLayerUrl = url;
        prefs.edit().putString(PREF_PLI_LAYER_URL, url).remove(PREF_PLI_OBJECT_ID).apply();
    }

    private void startPliScheduler() {
        stopPliScheduler();
        pliScheduler = Executors.newSingleThreadScheduledExecutor();
        // scheduleWithFixedDelay, not scheduleAtFixedRate: a PLI send performs blocking HTTP
        // with 15 s connect + 15 s read timeouts, so on a degraded link a tick can exceed the
        // 30 s period and fixed-RATE then runs ticks back-to-back with no gap, permanently
        // (Appendix A §5).
        pliScheduler.scheduleWithFixedDelay(this::sendPliUpdate, 0, 30, TimeUnit.SECONDS);
        Log.d(TAG, "PLI auto-send started");
    }

    private void stopPliScheduler() {
        if (pliScheduler != null) {
            pliScheduler.shutdownNow();
            pliScheduler = null;
        }
    }

    /** Stops sending, then keeps or deletes what this device already sent. Keeping is a real choice:
     * incident command may need the last position, now or for the after action review. */
    private void askKeepOrDeletePosition() {
        Context ctx = getMapView().getContext();
        if (pliLayerUrl == null || pliLayerUrl.isEmpty()) {
            Toast.makeText(ctx, "There is no team set up", Toast.LENGTH_SHORT).show();
            return;
        }
        dialog("Keep or delete your position?")
                .message("Both stop sending your position.\n\nKeep: your last position stays on the "
                        + "team's layer, so incident command can still see it or use it in the after "
                        + "action review.\n\nDelete: every position this device sent to the team's "
                        + "layer is removed. This can't be undone.")
                .mainButton("Keep", () -> {
                    sendSwitch.setChecked(false);
                    Toast.makeText(ctx, "Sending stopped. Your last position stays on the layer.",
                            Toast.LENGTH_LONG).show();
                })
                .button("Delete", this::deleteMyPosition)
                .button("Cancel", null)
                .show();
    }

    private void deleteMyPosition() {
        ScheduledExecutorService sending = pliScheduler;
        sendSwitch.setChecked(false);
        String url = pliLayerUrl;
        PointMapItem self = getMapView().getSelfMarker();
        submit(executor, () -> {
            String message;
            try {
                // A send already on its way would put the row back after the delete.
                if (sending != null && !sending.awaitTermination(60, TimeUnit.SECONDS)) {
                    throw new java.io.IOException("the last send is still running, try again");
                }
                String token = authManager.getToken();
                if (token == null) throw new java.io.IOException("sign in to ArcGIS first");
                int deleted = restClient.deletePliFeatures(url, token, self == null ? null : self.getUID());
                if (url.equals(pliLayerUrl)) prefs.edit().remove(PREF_PLI_OBJECT_ID).apply();
                message = deleted == 0 ? "This device has no position on the layer."
                        : "Your position was deleted from the layer.";
            } catch (Exception e) {
                Log.e(TAG, "deleting the PLI rows failed", e);
                message = "Your position was NOT deleted: " + e.getMessage();
            }
            String text = message;
            postToUi(() -> Toast.makeText(getMapView().getContext(), text, Toast.LENGTH_LONG).show());
        });
    }

    private void sendPliUpdate() {
        if (pliLayerUrl == null || pliLayerUrl.isEmpty()) return;
        String token = authManager.getToken();
        if (token == null) {
            Log.w(TAG, "PLI auto-send skipped: session expired, re-login required");
            return;
        }
        try {
            MapView mv = getMapView();
            if (mv == null) return;
            PointMapItem self = mv.getSelfMarker();
            if (self == null) return;

            GeoPoint pt  = self.getPoint();
            long     now = System.currentTimeMillis();
            String   icon    = self.getMetaString("icon",    "");
            String   remarks = self.getMetaString("remarks", "");
            String   how     = self.getMetaString("how",     "m-g");
            String   groupName = self.getMetaString("team",         "");
            String   groupRole = self.getMetaString("atakRoleType", "");
            String   username  = authManager.getUsername();

            // First send for this PLI layer creates the feature and remembers its objectId;
            // every send after that updates the same row in place instead of adding a new one.
            long objectId = prefs.getLong(PREF_PLI_OBJECT_ID, -1L);
            if (objectId < 0) {
                objectId = restClient.addPliFeature(
                        pliLayerUrl, token,
                        self.getUID(), self.getType(), mv.getDeviceCallsign(),
                        icon, remarks, how, username, groupName, groupRole,
                        pt.getLatitude(), pt.getLongitude(), pt.getAltitude(),
                        pt.getCE(), pt.getLE(),
                        now, now, now + 30_000L, "");
                if (objectId >= 0) {
                    prefs.edit().putLong(PREF_PLI_OBJECT_ID, objectId).apply();
                    Log.d(TAG, "PLI feature created, objectId=" + objectId);
                } else {
                    Log.w(TAG, "PLI add did not return an objectId — will retry as an add next tick");
                }
            } else {
                boolean updated = restClient.updatePliFeature(
                        pliLayerUrl, token, objectId,
                        self.getUID(), self.getType(), mv.getDeviceCallsign(),
                        icon, remarks, how, username, groupName, groupRole,
                        pt.getLatitude(), pt.getLongitude(), pt.getAltitude(),
                        pt.getCE(), pt.getLE(),
                        now, now, now + 30_000L, "");
                if (updated) {
                    Log.d(TAG, "PLI feature updated, objectId=" + objectId);
                } else {
                    // Feature's likely gone server-side — forget the id so the next tick adds
                    // a fresh one instead of updating a row that no longer exists.
                    prefs.edit().remove(PREF_PLI_OBJECT_ID).apply();
                    Log.w(TAG, "PLI update failed for objectId=" + objectId + " — will re-add next tick");
                }
            }

            if (pliHistoryOverlay != null) pliHistoryOverlay.addPoint(pt);
        } catch (Exception e) {
            Log.e(TAG, "PLI send failed", e);
        }
    }

    // -------------------------------------------------------------------------
    // Radial menu handler
    // -------------------------------------------------------------------------

    private void handleSendToLayer(String uid) {
        if (pliLayerUrl == null || pliLayerUrl.isEmpty()) {
            Toast.makeText(pluginContext,
                    "Join or start a team under My position in FeatureLink first",
                    Toast.LENGTH_LONG).show();
            return;
        }
        MapItem item = getMapView().getMapItem(uid);
        if (item == null) return;

        submit(executor, () -> {
            try {
                // Off the UI thread — a refresh here is a network call.
                final String token = authManager.getToken();
                GeoPoint pt = null;
                if (item instanceof PointMapItem) pt = ((PointMapItem) item).getPoint();
                if (pt == null) return;

                String callsign = item.getMetaString("callsign", item.getTitle());
                long   now      = System.currentTimeMillis();

                restClient.addPliFeature(
                        pliLayerUrl, token,
                        item.getUID(),
                        item.getType(),
                        callsign,
                        item.getMetaString("icon",    ""),
                        item.getMetaString("remarks", ""),
                        item.getMetaString("how",     "h-g-i-g-o"),
                        authManager.getUsername(),
                        item.getMetaString("team",         ""),
                        item.getMetaString("atakRoleType", ""),
                        pt.getLatitude(),
                        pt.getLongitude(),
                        pt.getAltitude(),
                        pt.getCE(),
                        pt.getLE(),
                        now,
                        now,
                        now + 7 * 24 * 60 * 60 * 1000L,
                        "");
                postToUi(() -> Toast.makeText(pluginContext,
                        callsign + " sent to " + teamName(), Toast.LENGTH_SHORT).show());
            } catch (Exception e) {
                Log.e(TAG, "Send to layer failed for " + uid, e);
                postToUi(() -> Toast.makeText(pluginContext,
                        "Not sent. Check your connection and your ArcGIS sign-in.", Toast.LENGTH_SHORT).show());
            }
        });
    }

    // -------------------------------------------------------------------------
    // Persistence helpers
    // -------------------------------------------------------------------------

    private void loadSavedData() {
        try {
            String privateJson = prefs.getString(PREF_LAYERS_JSON, null);
            if (privateJson != null) {
                JSONArray arr = new JSONArray(privateJson);
                for (int i = 0; i < arr.length(); i++)
                    privateLayers.add(ArcGISLayer.fromJson(arr.getJSONObject(i)));
            }
            String publicJson = prefs.getString(PREF_PUBLIC_LAYERS_JSON, null);
            if (publicJson != null) {
                JSONArray arr = new JSONArray(publicJson);
                for (int i = 0; i < arr.length(); i++)
                    publicLayers.add(ArcGISLayer.fromJson(arr.getJSONObject(i)));
            }
            String sharedPrivateJson = prefs.getString(PREF_SHARED_PRIVATE_LAYERS_JSON, null);
            if (sharedPrivateJson != null) {
                JSONArray arr = new JSONArray(sharedPrivateJson);
                for (int i = 0; i < arr.length(); i++)
                    sharedPrivateLayers.add(ArcGISLayer.fromJson(arr.getJSONObject(i)));
            }
            String sharedWithMeJson = prefs.getString(PREF_SHARED_WITH_ME_LAYERS_JSON, null);
            if (sharedWithMeJson != null) {
                JSONArray arr = new JSONArray(sharedWithMeJson);
                for (int i = 0; i < arr.length(); i++)
                    sharedWithMeLayers.add(ArcGISLayer.fromJson(arr.getJSONObject(i)));
            }
            // Earlier versions listed an address once for each ArcGIS item that uses it.
            List<ArcGISLayer> mine = ArcGISLayer.notListedYet(privateLayers, deviceLayers());
            privateLayers.clear();
            privateLayers.addAll(mine);
            List<ArcGISLayer> held = deviceLayers();
            held.addAll(mine);
            List<ArcGISLayer> withMe = ArcGISLayer.notListedYet(sharedWithMeLayers, held);
            sharedWithMeLayers.clear();
            sharedWithMeLayers.addAll(withMe);
            pliLayerUrl = prefs.getString(PREF_PLI_LAYER_URL, null);
            if (prefs.getBoolean(PREF_PLI_AUTO_SEND, false)) startPliScheduler();
        } catch (Exception e) {
            Log.e(TAG, "Failed to load saved layer data", e);
        }
        loadDisplayConfigs();
        accountLayersExpanded = prefs.getBoolean(PREF_SECTION_PRIVATE_EXPANDED, true);
        checkLayerRecurrence();
        startRecurrenceScheduler();   // C-25 — and keep checking, forever, not just once.
    }

    /** layerDisplayConfigs was purely in-memory until this — a plugin reload (device reboot,
     * ATAK force-stop/crash, or just closing the app) silently threw away every layer's
     * styling, so re-downloading it fell back to plain markers with no explanation. Persisted
     * the same way privateLayers/publicLayers already are. */
    private void saveDisplayConfigs() {
        try {
            JSONObject all = new JSONObject();
            for (Map.Entry<String, DisplayConfig> e : layerDisplayConfigs.entrySet()) {
                JSONObject compact = e.getValue().toCompactJson();
                compact.put("v", 2);
                compact.put("url", e.getKey());
                all.put(e.getKey(), compact);
            }
            prefs.edit().putString(PREF_DISPLAY_CONFIGS_JSON, all.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save display configs", e);
        }
    }

    private void loadDisplayConfigs() {
        try {
            String json = prefs.getString(PREF_DISPLAY_CONFIGS_JSON, null);
            if (json == null) return;
            JSONObject all = new JSONObject(json);
            java.util.Iterator<String> keys = all.keys();
            while (keys.hasNext()) {
                String url = keys.next();
                DisplayConfig cfg = DisplayConfig.fromJson(all.getJSONObject(url));
                if (cfg != null) layerDisplayConfigs.put(url, cfg);
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to load display configs", e);
        }
    }

    private void savePrivateLayers() {
        try {
            JSONArray arr = new JSONArray();
            for (ArcGISLayer l : privateLayers) arr.put(l.toJson());
            prefs.edit().putString(PREF_LAYERS_JSON, arr.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save private layers", e);
        }
    }

    private void savePublicLayers() {
        try {
            JSONArray arr = new JSONArray();
            for (ArcGISLayer l : publicLayers) arr.put(l.toJson());
            prefs.edit().putString(PREF_PUBLIC_LAYERS_JSON, arr.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save public layers", e);
        }
    }

    private void saveSharedPrivateLayers() {
        try {
            JSONArray arr = new JSONArray();
            for (ArcGISLayer l : sharedPrivateLayers) arr.put(l.toJson());
            prefs.edit().putString(PREF_SHARED_PRIVATE_LAYERS_JSON, arr.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save shared-private layers", e);
        }
    }

    private void saveSharedWithMeLayers() {
        try {
            JSONArray arr = new JSONArray();
            for (ArcGISLayer l : sharedWithMeLayers) arr.put(l.toJson());
            prefs.edit().putString(PREF_SHARED_WITH_ME_LAYERS_JSON, arr.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to save shared-with-me layers", e);
        }
    }

    private void restoreLayerPreferences(List<ArcGISLayer> layers, String prefKey) {
        try {
            String savedJson = prefs.getString(prefKey, null);
            if (savedJson == null) return;
            JSONArray arr = new JSONArray(savedJson);
            for (int i = 0; i < arr.length(); i++) {
                ArcGISLayer saved = ArcGISLayer.fromJson(arr.getJSONObject(i));
                for (ArcGISLayer fresh : layers) {
                    if (fresh.url.equals(saved.url)) {
                        fresh.downloadEnabled    = saved.downloadEnabled;
                        fresh.recurrenceInterval = saved.recurrenceInterval;
                        fresh.recurrenceUnit     = saved.recurrenceUnit;
                        fresh.lastSync           = saved.lastSync;
                        break;
                    }
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to restore layer prefs", e);
        }
    }

    private static boolean noneFailed(List<ArcGISLayer> layers) {
        for (ArcGISLayer layer : layers) if (!layer.problem.isEmpty()) return false;
        return true;
    }

    private void checkLayerRecurrence() {
        // Deliberately excludes privateLayers/sharedWithMeLayers — those are the "My ArcGIS
        // Layers"/"Shared with me" browse lists, never-yet-downloaded items the user hasn't
        // opted into. Every fresh ArcGISLayer defaults to a 180s recurrence with lastSync=0,
        // which reads as "always overdue" — auto-refreshing this loop against the browse lists
        // used to silently download every browsable layer in the account on every plugin load.
        // Only layers already on-device (sharedPrivateLayers/publicLayers) get auto-refreshed.
        // C-28 — the scan itself no longer runs inside an executor task. It used to call
        // downloadLayer() from inside executor.submit(), and downloadLayer() submits to the same
        // pool: a task occupying a thread while enqueuing more work to that pool is a
        // self-deadlock hazard the moment the pool saturates, which with 2 threads and 2+ overdue
        // layers it did. The scan is now a cheap main-thread pass that dispatches each download
        // independently onto the BACKGROUND pool, so an automatic refresh can never starve a
        // user-initiated action.
        final long now = System.currentTimeMillis();
        int dispatched = 0;
        for (ArcGISLayer layer : new ArrayList<>(sharedPrivateLayers)) {
            if (layer.isRefreshDue(now)) {
                downloadLayer(layer, bgExecutor);
                dispatched++;
            }
        }
        for (ArcGISLayer layer : new ArrayList<>(publicLayers)) {
            if (layer.isRefreshDue(now)) {
                downloadLayer(layer, bgExecutor);
                dispatched++;
            }
        }
        if (dispatched > 0) Log.d(TAG, "checkLayerRecurrence: dispatched " + dispatched + " refresh(es)");
    }

    /**
     * C-25 — the advertised per-layer auto-refresh never actually repeated.
     * {@code checkLayerRecurrence()} ran exactly once, from {@code loadSavedData()} at
     * construction, and was never scheduled; the "Refresh every N seconds" field the operator
     * edits and the plugin persists therefore did nothing after the first plugin load.
     *
     * <p>{@code scheduleWithFixedDelay} (not {@code scheduleAtFixedRate}) so a slow sweep cannot
     * accumulate back-to-back catch-up ticks on a degraded link. The tick posts to the main
     * thread because the layer lists are main-thread-confined.
     */
    private static final long RECURRENCE_TICK_SECONDS = 30;

    private void startRecurrenceScheduler() {
        stopRecurrenceScheduler();
        recurrenceScheduler = Executors.newSingleThreadScheduledExecutor(namedThreads("fl-recur"));
        recurrenceScheduler.scheduleWithFixedDelay(
                () -> postToUi(this::checkLayerRecurrence),
                RECURRENCE_TICK_SECONDS, RECURRENCE_TICK_SECONDS, TimeUnit.SECONDS);
        Log.d(TAG, "Layer auto-refresh scheduler started (" + RECURRENCE_TICK_SECONDS + "s tick)");
    }

    private void stopRecurrenceScheduler() {
        if (recurrenceScheduler != null) {
            recurrenceScheduler.shutdownNow();
            recurrenceScheduler = null;
        }
    }

    // -------------------------------------------------------------------------
    // Utility
    // -------------------------------------------------------------------------

    /** {@code String.join} is API 26+ and {@code Map.getOrDefault} is API 24+ — both were called
     * against a declared {@code minSdkVersion 21} with no desugaring, so on an API 21-25 device
     * resolving a display config threw {@code NoSuchMethodError} and the download crashed
     * (C-37). minSdk is now 26, but these helpers keep the code independent of that. */
    private static String joinLines(java.util.Collection<String> parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (sb.length() > 0) sb.append('\n');
            sb.append(p);
        }
        return sb.toString();
    }

    private static String attrOrMissing(Map<String, String> attrs, String key) {
        if (attrs == null || key == null) return "<missing>";
        String v = attrs.get(key);
        return v != null ? v : "<missing>";
    }

    // -------------------------------------------------------------------------
    // DropDownReceiver callbacks
    // -------------------------------------------------------------------------

    @Override
    public void onReceive(Context context, Intent intent) {
        final String action = intent.getAction();
        if (action == null) return;
        if (SHOW_PLUGIN.equals(action)) {
            showDropDown(mainView, HALF_WIDTH, FULL_HEIGHT, FULL_WIDTH, HALF_HEIGHT, this);
        } else if (SEND_TO_LAYER.equals(action)) {
            String uid = intent.getStringExtra("uid");
            if (uid != null) handleSendToLayer(uid);
        } else if (IMPORT_CONFIG.equals(action)) {
            String config = intent.getStringExtra("config");
            String source = intent.getStringExtra("source");
            Log.d(TAG, "IMPORT_CONFIG received, payload length=" + (config != null ? config.length() : -1));
            if (config == null || config.isEmpty()) return;
            if (config.length() > MAX_IMPORT_CONFIG_LENGTH) {
                Toast.makeText(pluginContext, "Rejected an oversized configuration payload",
                        Toast.LENGTH_LONG).show();
                return;
            }
            // Appendix A §12.2: a same-process broadcast is delivered twice (once via
            // AtakBroadcast's DocumentedIntentFilter, once via the Context registration), which
            // applied the config twice and produced duplicate layers/markers.
            if (isDuplicateImport(config)) {
                Log.d(TAG, "IMPORT_CONFIG: ignoring duplicate delivery of the same payload");
                return;
            }
            hideOverlay();
            confirmExternalConfig(config, source == null ? "an external application" : source);
        } else if (OAuthCallbackActivity.BROADCAST_ACTION.equals(action)) {
            // C-09 — the external-browser leg of the OAuth flow. state is validated inside
            // ArcGISAuthManager.handleAuthCode against the in-memory pending nonce.
            String code  = intent.getStringExtra("code");
            String state = intent.getStringExtra("state");
            String error = intent.getStringExtra("error");
            handlePendingOAuthCode(code, state, error);
        }
    }

    /** A display config is a few KB of JSON. */
    private static final int MAX_IMPORT_CONFIG_LENGTH = 512 * 1024;
    /** Window within which an identical payload is treated as a duplicate delivery. */
    private static final long IMPORT_DEDUPE_WINDOW_MS = 5_000L;
    private String lastImportPayloadHash = null;
    private long lastImportAtMs = 0;

    private boolean isDuplicateImport(String config) {
        String hash = Integer.toHexString(config.hashCode()) + ":" + config.length();
        long now = System.currentTimeMillis();
        boolean dup = hash.equals(lastImportPayloadHash)
                && (now - lastImportAtMs) < IMPORT_DEDUPE_WINDOW_MS;
        lastImportPayloadHash = hash;
        lastImportAtMs = now;
        return dup;
    }

    /**
     * C-02 — mandatory operator consent before applying any externally-sourced configuration.
     *
     * <p>The IMPORT_CONFIG path used to apply straight through to {@code applyScannedPayload()}
     * with no confirmation anywhere: it added feature layers to the operator's map, fetched
     * attacker-chosen URLs, wrote attacker-named iconset zips to external storage, and rendered
     * attacker-controlled markers. Even with the signature-level permission now guarding the
     * broadcast, an externally-delivered config is not something that should land on a tactical
     * map without the operator seeing where it came from and what it points at. The QR path at
     * least involves a deliberate camera action; this path involved none.
     *
     * <p>A {@code pli_endpoint} payload is <b>never</b> auto-applied — repointing where the
     * operator's own position reports are transmitted is the single most consequential thing this
     * payload can do, so it is called out explicitly in the prompt.
     */
    private void confirmExternalConfig(String config, String source) {
        final List<String> targets = extractTargetUrls(config);
        final boolean repointsPli = mentionsPliEndpoint(config);

        StringBuilder msg = new StringBuilder();
        msg.append("Source: ").append(source).append("\n\n");
        if (targets.isEmpty()) {
            msg.append("Target: (no service URL declared in the payload)\n");
        } else {
            msg.append("This configuration points at:\n");
            for (String t : targets) msg.append("  • ").append(t).append('\n');
        }
        if (repointsPli) {
            msg.append("\nWARNING: this payload changes your PLI endpoint — the destination your "
                    + "own position reports are sent to. Only accept this if you know who "
                    + "issued it.");
        }
        msg.append("\nApplying it will add layers to your map and download features from those "
                + "addresses.");

        dialog(pluginContext.getString(R.string.import_config_title))
                .message(msg.toString())
                .mustAnswer()
                .mainButton(pluginContext.getString(R.string.import_config_accept),
                        () -> applyScannedPayload(config))
                .button(pluginContext.getString(R.string.import_config_reject),
                        () -> Log.i(TAG, "Operator rejected an external configuration from " + source))
                .show();
    }

    /** Pulls every service URL out of a payload for display in the consent prompt. Best-effort
     * and defensive: this runs against untrusted input. */
    private static List<String> extractTargetUrls(String config) {
        List<String> out = new ArrayList<>();
        try {
            JSONObject o = new JSONObject(config);
            for (String key : new String[]{"url", "featureLayerUrl", "layerUrl", "portal", "pli_url"}) {
                String v = o.optString(key, "");
                if (!v.isEmpty() && !out.contains(v)) out.add(v);
            }
            JSONArray layers = o.optJSONArray("layers");
            if (layers != null) {
                for (int i = 0; i < layers.length() && out.size() < 10; i++) {
                    JSONObject l = layers.optJSONObject(i);
                    if (l == null) continue;
                    String v = l.optString("url", "");
                    if (!v.isEmpty() && !out.contains(v)) out.add(v);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not extract target URLs from an external config payload", e);
        }
        return out;
    }

    private static boolean mentionsPliEndpoint(String config) {
        try {
            JSONObject o = new JSONObject(config);
            return "pli_endpoint".equals(o.optString("type", ""))
                    || o.has("pli_endpoint") || o.has("pli_url");
        } catch (Exception e) {
            return config.contains("pli_endpoint");
        }
    }

    @Override public void onDropDownSelectionRemoved() {}
    @Override public void onDropDownClose() { hideOAuthWebView(); hideOverlay(); }
    @Override public void onDropDownSizeChanged(double width, double height) {}
    @Override public void onDropDownVisible(boolean visible) {}

    @Override
    protected boolean onBackButtonPressed() {
        // Appendix A §12.3: the OAuth container was not checked, so Back mid-sign-in closed the
        // whole drop-down and left the WebView and its decor-view layout listener attached.
        if (oauthWebViewContainer != null
                && oauthWebViewContainer.getVisibility() == View.VISIBLE) {
            hideOAuthWebView();
            authManager.cancelOAuthFlow();
            return true;
        }
        if (isOverlayShowing()) {
            hideOverlay();
            return true;
        }
        if (currentPage == PAGE_POSITION && switchingTeam) {
            setSwitchingTeam(false);
            return true;
        }
        return false;
    }

    @Override
    public void disposeImpl() {
        // Order matters. The flag goes first so no in-flight task's posted lambda can touch a
        // view after this point (Appendix A §5), and map-item removal happens before anything
        // that can throw, so a partial-initialisation teardown cannot leave the plugin's markers
        // stranded on the map with no owner (Appendix A §6).
        disposed = true;

        for (String url : layerDrawing.urls()) {
            try { layerDrawing.remove(url); } catch (Exception e) { Log.w(TAG, "removeItem failed", e); }
        }

        // Not called before: if the plugin was torn down while the OAuth WebView was showing, the
        // ViewTreeObserver.OnGlobalLayoutListener registered on ATAK's OWN decorView was never
        // removed, permanently leaking the whole plugin view tree into the host app.
        try { hideOAuthWebView(); } catch (Exception e) { Log.w(TAG, "hideOAuthWebView failed", e); }

        // FeatureLinkImporter.receiver is a static field holding this receiver. It is nulled in
        // FeatureLinkMapComponent.onDestroyImpl(), but the two teardown paths have no documented
        // ordering guarantee — on any path that reaches disposeImpl() without onDestroyImpl(),
        // that static leaks pluginContext, mainView and every inflated View. Null it here too.
        FeatureLinkImporter.receiver = null;

        stopPliScheduler();
        stopRecurrenceScheduler();
        mainHandler.removeCallbacksAndMessages(null);

        shutdownPool(executor, "interactive");
        shutdownPool(bgExecutor, "background");
        shutdownPool(statsExecutor, "statistics");

        if (prefFileResultReceiver != null) {
            try {
                AtakBroadcast.getInstance().unregisterReceiver(prefFileResultReceiver);
            } catch (IllegalArgumentException e) {
                // Never successfully registered — previously this propagated and aborted the
                // rest of teardown, stranding every marker the plugin had added.
                Log.w(TAG, "prefFileResultReceiver was not registered", e);
            }
            prefFileResultReceiver = null;
        }
    }

    private void shutdownPool(ExecutorService pool, String label) {
        List<Runnable> abandoned = pool.shutdownNow();
        if (!abandoned.isEmpty()) {
            Log.d(TAG, "disposeImpl: abandoned " + abandoned.size() + " queued " + label + " task(s)");
        }
        try {
            if (!pool.awaitTermination(2, TimeUnit.SECONDS)) {
                Log.w(TAG, "disposeImpl: " + label + " pool did not terminate within 2s");
            }
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
        }
    }
}
