package com.atakmap.android.featurelink;

import android.widget.Toast;

import com.atakmap.android.maps.MapView;
import com.atakmap.android.missionpackage.api.SaveAndSendCallback;
import com.atakmap.android.missionpackage.file.task.MissionPackageBaseTask;
import com.atakmap.coremap.filesystem.FileSystemUtils;

import java.io.File;

/**
 * Tells the user whether ATAK could write the data package for a shared layer. ATAK had its own
 * class for this, ToastSaveCallback, and removed it in 5.9.
 *
 * <p>ATAK creates this class by name, looking in every loaded plugin, so it must stay public with a
 * public no-argument constructor. The proguard rules keep its name.
 */
public class ShareSentCallback implements SaveAndSendCallback {

    @Override
    public void onMissionPackageTaskComplete(MissionPackageBaseTask task, boolean success) {
        MapView mapView = task.getMapView();
        if (mapView == null) return;
        mapView.post(() -> Toast.makeText(task.getContext(), success
                ? "Exported: " + FileSystemUtils.prettyPrint(new File(task.getManifest().getLastSavedPath()))
                : "Failed to export: " + task.getManifest().getName(), Toast.LENGTH_SHORT).show());
    }
}
