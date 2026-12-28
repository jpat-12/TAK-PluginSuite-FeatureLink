using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using FeatureLink.Models;
using FeatureLink.Services;
using Prism.Commands;

namespace FeatureLink.ViewModels
{
    /// <summary>
    /// What the panel shows besides the layers themselves: the open layer page, the count above the
    /// list, and which part of My position is on screen. None of it is saved except a changed refresh
    /// interval, which is the layer's own setting.
    /// </summary>
    public partial class FeatureLinkDockPane
    {
        /// <summary>How often "updated 1 min ago" is worked out again.</summary>
        private static readonly TimeSpan SummaryInterval = TimeSpan.FromSeconds(30);

        private DispatcherTimer _summaryTimer;
        private int _updateAllInFlight;

        private void StartPanel()
        {
            foreach (var list in new INotifyCollectionChanged[] { PrivateLayers, PublicLayers, SharedPrivateLayers })
                list.CollectionChanged += (s, e) => RaiseLayersChanged();

            _summaryTimer = new DispatcherTimer(SummaryInterval, DispatcherPriority.Background,
                (s, e) => { foreach (var layer in AllLayers()) layer.RaiseSummaryChanged(); }, _dispatcher);
        }

        private void StopPanel() => _summaryTimer?.Stop();

        private IEnumerable<ArcGisLayer> AllLayers() => OnDeviceLayers().Concat(PrivateLayers).ToList();

        private void RaiseLayersChanged()
        {
            RaisePropertyChanged(nameof(LayerCountText));
            RaisePropertyChanged(nameof(HasNoLayers));
        }

        // ── Status line ──────────────────────────────────────────────────────────

        private ICommand _clearStatusCommand;
        public ICommand ClearStatusCommand => _clearStatusCommand
            ?? (_clearStatusCommand = new DelegateCommand(() => StatusText = string.Empty));

        // ── Layers tab ───────────────────────────────────────────────────────────

        public string LayerCountText => PanelText.LayerCount(
            OnDeviceLayers().Count(l => l.Visible && l.AllFeatures != null && l.AllFeatures.Count > 0),
            OnDeviceLayers().Count());

        public bool HasNoLayers => !AllLayers().Any();

        private ICommand _updateAllLayersCommand;
        public ICommand UpdateAllLayersCommand => _updateAllLayersCommand
            ?? (_updateAllLayersCommand = new DelegateCommand(
                () => RunGuarded(OnUpdateAllLayersAsync(), "update")));

        /// <summary>Every layer on this device, one after the other as the auto-refresh does it, then
        /// the list of what the ArcGIS account holds.</summary>
        private async Task OnUpdateAllLayersAsync()
        {
            if (Interlocked.CompareExchange(ref _updateAllInFlight, 1, 0) != 0) return;
            try
            {
                var layers = await RunOnUiAsync(() => OnDeviceLayers().ToList()).ConfigureAwait(false);
                if (layers.Count == 0 && !IsAuthenticated)
                {
                    SetStatus("There is nothing to update yet. Add a layer first.");
                    return;
                }
                foreach (var layer in layers)
                {
                    if (_lifetime.IsCancellationRequested) return;
                    await OnDownloadLayerAsync(layer).ConfigureAwait(false);
                }
                await OnRefreshLayersAsync().ConfigureAwait(false);
            }
            finally
            {
                Interlocked.Exchange(ref _updateAllInFlight, 0);
            }
        }

        // ── One layer ────────────────────────────────────────────────────────────

        private ArcGisLayer _selectedLayer;
        /// <summary>The layer whose page is open, or null.</summary>
        public ArcGisLayer SelectedLayer
        {
            get => _selectedLayer;
            private set
            {
                _selectedLayer = value;
                _isTypingRefresh = false;
                RaisePropertyChanged(nameof(SelectedLayer));
                RaiseRefreshChanged();
            }
        }

        private ICommand _openLayerCommand;
        public ICommand OpenLayerCommand => _openLayerCommand
            ?? (_openLayerCommand = new DelegateCommand<ArcGisLayer>(layer =>
            {
                if (layer == null) return;
                SelectedLayer = layer;
                OverlayPageIndex = 2;
                IsOverlayVisible = true;
            }));

        private int RefreshSeconds =>
            SelectedLayer == null ? 0 : (int)SelectedLayer.RecurrenceTimeSpan().TotalSeconds;

        public IReadOnlyList<RefreshChoice> RefreshChoices => PanelText.RefreshChoices(RefreshSeconds);

        public RefreshChoice SelectedRefreshChoice
        {
            get => new RefreshChoice(_isTypingRefresh ? RefreshChoice.OtherSeconds : RefreshSeconds);
            set
            {
                // WPF clears the selection for a moment when the list is rebuilt.
                if (value == null || SelectedLayer == null || value.Equals(SelectedRefreshChoice)) return;
                _isTypingRefresh = value.Seconds == RefreshChoice.OtherSeconds;
                if (!_isTypingRefresh) SetRefreshSeconds(value.Seconds);
                RaisePropertyChanged(nameof(IsTypingRefresh));
            }
        }

        private bool _isTypingRefresh;
        /// <summary>The operator picked Other and types the seconds.</summary>
        public bool IsTypingRefresh => _isTypingRefresh;

        private ICommand _setRefreshSecondsCommand;
        public ICommand SetRefreshSecondsCommand => _setRefreshSecondsCommand
            ?? (_setRefreshSecondsCommand = new DelegateCommand<string>(text => Guard(() =>
            {
                int seconds;
                if (!int.TryParse((text ?? string.Empty).Trim(), NumberStyles.None,
                        CultureInfo.CurrentCulture, out seconds))
                {
                    SetStatus("Type the seconds as a whole number, for example 120.");
                    return;
                }
                _isTypingRefresh = false;
                SetRefreshSeconds(seconds);
                if (seconds > 0 && seconds < ArcGisLayer.MinRecurrenceSeconds)
                    SetStatus($"A layer can refresh every {ArcGisLayer.MinRecurrenceSeconds} seconds at most, "
                              + "so it was set to that.");
            }, "change the refresh interval")));

        private void SetRefreshSeconds(int seconds)
        {
            SelectedLayer.RecurrenceUnit = ArcGisLayer.DefaultRecurrenceUnit;
            SelectedLayer.RecurrenceInterval = seconds;
            SaveSettings();
            RaiseRefreshChanged();
        }

        private void RaiseRefreshChanged()
        {
            RaisePropertyChanged(nameof(RefreshChoices));
            RaisePropertyChanged(nameof(SelectedRefreshChoice));
            RaisePropertyChanged(nameof(IsTypingRefresh));
        }

        // ── My position ──────────────────────────────────────────────────────────

        private enum TeamForm { None, Choose, PasteLink, NewTeam }
        private TeamForm _teamForm = TeamForm.None;

        public string PositionHeadline => PanelText.PositionHeadline(PanelText.TeamName(PliLayerUrl),
            PliAutoSendEnabled, IsAuthenticated, _consecutivePliFailures, _lastPliSuccessUtc != DateTime.MinValue);

        public string PositionDetail => PanelText.PositionDetail(
            PliAutoSendEnabled, IsAuthenticated, (int)PliSendInterval.TotalSeconds);

        /// <summary>Nothing goes out without a sign-in, so sending can't be switched on before that. It
        /// can still be switched off.</summary>
        public bool CanSwitchPosition => IsAuthenticated || PliAutoSendEnabled;

        /// <summary>A team is set and no other one is being chosen.</summary>
        public bool IsTeamShown => IsPliConfigured && _teamForm == TeamForm.None;

        /// <summary>Joining or starting a team needs an ArcGIS sign-in, so that comes first.</summary>
        public bool IsSignInNeeded => !IsTeamShown && !IsAuthenticated;
        public bool IsChoosingTeam => !IsTeamShown && IsAuthenticated
            && (_teamForm == TeamForm.None || _teamForm == TeamForm.Choose);
        public bool IsPastingTeamLink => IsAuthenticated && _teamForm == TeamForm.PasteLink;
        public bool IsNamingTeam => IsAuthenticated && _teamForm == TeamForm.NewTeam;

        /// <summary>There is something to go back to from the part on screen.</summary>
        public bool CanLeaveTeamForm => _teamForm != TeamForm.None;

        private ICommand _switchTeamCommand, _pasteTeamLinkCommand, _nameTeamCommand, _leaveTeamFormCommand;
        public ICommand SwitchTeamCommand => _switchTeamCommand
            ?? (_switchTeamCommand = new DelegateCommand(() => ShowTeamForm(TeamForm.Choose)));
        public ICommand PasteTeamLinkCommand => _pasteTeamLinkCommand
            ?? (_pasteTeamLinkCommand = new DelegateCommand(() => ShowTeamForm(TeamForm.PasteLink)));
        public ICommand NameTeamCommand => _nameTeamCommand
            ?? (_nameTeamCommand = new DelegateCommand(() => ShowTeamForm(TeamForm.NewTeam)));
        public ICommand LeaveTeamFormCommand => _leaveTeamFormCommand
            ?? (_leaveTeamFormCommand = new DelegateCommand(() => ShowTeamForm(
                _teamForm == TeamForm.Choose || !IsPliConfigured ? TeamForm.None : TeamForm.Choose)));

        private void ShowTeamForm(TeamForm form)
        {
            _teamForm = form;
            PliStatusText = string.Empty;
            RaisePositionChanged();
        }

        private void CloseTeamForm()
        {
            _teamForm = TeamForm.None;
            RaisePositionChanged();
        }

        private void RaisePositionChanged()
        {
            RaisePropertyChanged(nameof(PositionHeadline));
            RaisePropertyChanged(nameof(PositionDetail));
            RaisePropertyChanged(nameof(CanSwitchPosition));
            RaisePropertyChanged(nameof(IsTeamShown));
            RaisePropertyChanged(nameof(IsSignInNeeded));
            RaisePropertyChanged(nameof(IsChoosingTeam));
            RaisePropertyChanged(nameof(IsPastingTeamLink));
            RaisePropertyChanged(nameof(IsNamingTeam));
            RaisePropertyChanged(nameof(CanLeaveTeamForm));
        }

        private ICommand _copyTeamLinkCommand;
        /// <summary>The link the others paste under Paste a link. It opens nothing by itself: ArcGIS
        /// still decides who may write to the layer.</summary>
        public ICommand CopyTeamLinkCommand => _copyTeamLinkCommand
            ?? (_copyTeamLinkCommand = new DelegateCommand(() => Guard(() =>
            {
                Clipboard.SetText(PliLayerUrl);
                SetStatus("Link copied. Your teammate pastes it on their My position tab.");
            }, "copy the link")));
    }
}
