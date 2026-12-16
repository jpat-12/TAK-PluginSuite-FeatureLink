using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Input;
using FeatureLink.Models;
using FeatureLink.Services;
using Prism.Commands;

namespace FeatureLink.ViewModels
{
    /// <summary>
    /// T-618: send an operator's edit of a downloaded marker back to its feature layer — the
    /// WinTAK counterpart of an ATAK radial action on the marker.
    ///
    /// <para>WinTAK gives plugins no per-item context menu (README, "Radial-menu send to
    /// layer"), so the action is reached two ways instead: an arrow on each row of a layer's
    /// feature list, and "Pick an edited marker on the map", which puts the map into the same
    /// click-to-pick mode the data-package selection uses and acts on the marker clicked.</para>
    ///
    /// <para>The decision of what to send is in <see cref="FeatureEdits"/> and unit-tested; this
    /// file is the WinTAK plumbing around it.</para>
    /// </summary>
    public partial class FeatureLinkDockPane
    {
        private ICommand _sendFeatureEditsCommand;
        private ICommand _pickEditedFeatureCommand;
        private MapAreaSelector _editPicker;
        private int _featureEditInFlight;

        /// <summary>Row arrow in a layer's feature list.</summary>
        public ICommand SendFeatureEditsCommand => _sendFeatureEditsCommand
            ?? (_sendFeatureEditsCommand = new DelegateCommand<LayerFeature>(
                feature => RunGuarded(SendFeatureEditsAsync(feature), "send feature edits")));

        /// <summary>Layers tab: pick the edited marker on the map. A second press cancels.</summary>
        public ICommand PickEditedFeatureCommand => _pickEditedFeatureCommand
            ?? (_pickEditedFeatureCommand = new DelegateCommand(
                () => Guard(TogglePickEditedFeature, "pick edited feature")));

        private void TogglePickEditedFeature()
        {
            if (_editPicker != null && _editPicker.IsActive)
            {
                StopFeatureEditPicker();
                SetStatus("Stopped picking.");
                return;
            }

            // The data-package selection has its own picker; only one may hold the map.
            if (_mapSelector != null && _mapSelector.IsActive) _mapSelector.Stop();

            if (_editPicker == null)
            {
                _editPicker = new MapAreaSelector(() => MapViewController);
                _editPicker.FeatureClicked += OnEditedFeatureClicked;
            }

            if (!_editPicker.Start(MapAreaSelector.Mode.Points))
            {
                SetStatus("This WinTAK build does not let plugins pick map items; use the arrow "
                          + "beside the feature in its layer's feature list instead.");
                return;
            }
            SetStatus("Click the edited FeatureLink marker on the map (press the button again to cancel).");
        }

        private void StopFeatureEditPicker()
        {
            try { _editPicker?.Stop(); }
            catch (Exception ex) { Log.Warn("Could not stop the edit picker: " + ex.Message); }
        }

        private void OnEditedFeatureClicked(IList<string> uids)
        {
            var found = uids == null ? null : uids.Select(FindPlottedFeature).FirstOrDefault(f => f != null);
            if (found == null)
            {
                SetStatus("That map item is not part of a downloaded FeatureLink layer. Click a "
                          + "FeatureLink marker, or press the button again to cancel.");
                return;
            }
            StopFeatureEditPicker();
            RunGuarded(SendFeatureEditsAsync(found), "send feature edits");
        }

        /// <summary>The plotted feature with this marker uid, from any on-device layer.</summary>
        private LayerFeature FindPlottedFeature(string uid)
        {
            if (string.IsNullOrEmpty(uid)) return null;
            return OnDeviceLayers()
                .SelectMany(l => l.AllFeatures ?? new List<LayerFeature>())
                .FirstOrDefault(f => string.Equals(f.Uid, uid, StringComparison.Ordinal));
        }

        private IEnumerable<ArcGisLayer> OnDeviceLayers() =>
            SharedPrivateLayers.Concat(PublicLayers).ToList();

        private async Task SendFeatureEditsAsync(LayerFeature feature)
        {
            if (feature == null) return;
            if (Interlocked.CompareExchange(ref _featureEditInFlight, 1, 0) != 0)
            {
                SetStatus("Already sending an edit; wait for it to finish.");
                return;
            }

            CancellationTokenSource cts = null;
            try
            {
                var layer = await RunOnUiAsync(() => OnDeviceLayers().FirstOrDefault(
                    l => l.AllFeatures != null && l.AllFeatures.Contains(feature))).ConfigureAwait(false);
                string name = feature.PlottedCallsign ?? feature.Callsign ?? feature.Uid;
                if (layer == null)
                {
                    SetStatus($"\"{name}\" is no longer on the map; sync its layer and try again.");
                    return;
                }

                long objectId;
                if (!FeatureEdits.TryParseObjectId(feature.ObjectId, out objectId))
                {
                    SetStatus($"Cannot send edits for \"{name}\": \"{layer.Name}\" did not return "
                              + "object IDs, so the edit cannot be matched to a row.");
                    return;
                }

                // Read the marker as WinTAK holds it now. Map items are not dispatcher-bound
                // (see PostFeatureAsCotAsync), but reading on the UI thread keeps it in step with
                // an edit the operator just made there.
                var snapshot = await RunOnUiAsync(() =>
                    FeatureEdits.ReadMarker(_mapItemFinder?.GetMapItem(feature.Uid))).ConfigureAwait(false);

                var plan = FeatureEdits.Plan(feature, snapshot);
                if (!plan.HasChanges)
                {
                    string why = !snapshot.HasPosition && snapshot.Callsign == null && snapshot.Remarks == null
                        ? "WinTAK did not expose the marker's current state to the plugin."
                        : plan.NotSent.Count > 0
                            ? "Not sendable: " + string.Join(" ", plan.NotSent)
                            : "Its position, name and remarks match the layer.";
                    SetStatus($"No edits to send for \"{name}\". {why}");
                    return;
                }

                bool go = await RunOnUiAsync(() => DialogService.Confirm(
                    plan.Describe(layer.Name, name), "Send edits to feature layer")).ConfigureAwait(false);
                if (!go)
                {
                    SetStatus("Edits not sent.");
                    return;
                }

                var ct = LinkedToken(OperationTimeout, out cts);
                string token = layer.IsPrivate ? await _authService.GetTokenAsync(ct).ConfigureAwait(false) : null;
                if (layer.IsPrivate && token == null)
                {
                    SetStatus("Cannot send edits — session expired, please sign in again.");
                    return;
                }

                string oidField = await _restClient.GetObjectIdFieldNameAsync(layer.Url, token, ct)
                    .ConfigureAwait(false);
                var updates = FeatureEdits.BuildUpdates(oidField, objectId, plan);
                string failure = await _restClient.SendFeatureUpdateAsync(layer.Url, token, updates, ct)
                    .ConfigureAwait(false);
                if (failure != null)
                {
                    Log.Warn($"Feature edit rejected for {Log.Redact(layer.Url)}: {failure}");
                    SetStatus($"\"{name}\" was not updated. {failure}");
                    return;
                }

                // The sent state is the new baseline, so pressing the arrow again sends nothing
                // until the marker changes again. The next sync replaces it with the server's copy.
                RunOnUi(() => ApplySentBaseline(layer, feature.Uid, plan));
                Log.Info($"Sent feature edits for object {objectId} to {Log.Redact(layer.Url)}.");
                SetStatus($"Sent edits for \"{name}\" to \"{layer.Name}\".");
            }
            catch (OperationCanceledException) { SetStatus("Sending the edit timed out."); }
            catch (Exception ex)
            {
                Log.Error("Sending feature edits failed.", ex);
                SetStatus($"Could not send the edit: {Describe(ex)}");
            }
            finally
            {
                cts?.Dispose();
                Interlocked.Exchange(ref _featureEditInFlight, 0);
            }
        }

        /// <summary>Updates both copies of the feature (the capped list and the uncapped pool are
        /// separate objects) to what was just sent.</summary>
        private static void ApplySentBaseline(ArcGisLayer layer, string uid, FeatureEditPlan plan)
        {
            var copies = (layer.AllFeatures ?? new List<LayerFeature>())
                .Concat(layer.Features)
                .Where(f => string.Equals(f.Uid, uid, StringComparison.Ordinal));
            foreach (var f in copies)
            {
                if (plan.MovePosition) { f.Lat = plan.NewLat; f.Lon = plan.NewLon; }
                if (plan.CallsignField != null) f.PlottedCallsign = plan.NewCallsign;
                if (plan.RemarksField != null) f.PlottedRemarks = plan.NewRemarks;
            }
        }
    }
}
