using System.Collections.Generic;
using FeatureLink.Models;
using FeatureLink.Services;
using Newtonsoft.Json.Linq;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>T-618: deciding what to send when an operator edits a downloaded marker, and the
    /// applyEdits payload it becomes. All values are synthetic.</summary>
    public class FeatureEditsTests
    {
        private static Dictionary<string, string> Attrs(params string[] kv)
        {
            var d = new Dictionary<string, string>();
            for (int i = 0; i + 1 < kv.Length; i += 2) d[kv[i]] = kv[i + 1];
            return d;
        }

        private static LayerFeature Plotted(string callsign, string remarks, Dictionary<string, string> attrs,
            string kind = "point", string label = null, string displayField = "NAME")
        {
            var lf = new LayerFeature { Uid = "u-1", Callsign = callsign, Lat = 40.0, Lon = -88.0, Label = label };
            FeatureEdits.CaptureSource(lf, attrs, kind, "OBJECTID", displayField, remarks);
            return lf;
        }

        // ── CaptureSource ───────────────────────────────────────────────────────────

        [Fact]
        public void CaptureRecordsObjectIdAndSourceColumns()
        {
            var lf = Plotted("Alpha", "note", Attrs("OBJECTID", "17", "NAME", "Alpha", "tak_remarks", "note"));
            Assert.Equal("17", lf.ObjectId);
            Assert.Equal("NAME", lf.CallsignField);
            Assert.Equal("tak_remarks", lf.RemarksField);
            Assert.Equal("Alpha", lf.PlottedCallsign);
            Assert.Equal("note", lf.PlottedRemarks);
            Assert.Equal("point", lf.GeometryKind);
        }

        [Fact]
        public void TakCallsignColumnWinsOverDisplayField()
        {
            var lf = Plotted("Alpha", "", Attrs("OBJECTID", "1", "tak_callsign", "Alpha", "NAME", "Alpha"));
            Assert.Equal("tak_callsign", lf.CallsignField);
        }

        [Fact]
        public void LabelFromAnotherColumnIsTraced()
        {
            // A label config shows UNIT_ID on the map; that is the column an edit must go to.
            var lf = Plotted("Alpha", "", Attrs("OBJECTID", "1", "NAME", "Alpha", "UNIT_ID", "E-12"), label: "E-12");
            Assert.Equal("E-12", lf.PlottedCallsign);
            Assert.Equal("UNIT_ID", lf.CallsignField);
        }

        [Fact]
        public void DerivedOrAmbiguousNamesHaveNoSourceColumn()
        {
            Assert.Null(Plotted("Feature-3", "", Attrs("OBJECTID", "1")).CallsignField);
            // The same value in two non-preferred columns: which to write is unknowable.
            Assert.Null(Plotted("X", "", Attrs("OBJECTID", "1", "A", "X", "B", "X"), displayField: null).CallsignField);
        }

        [Fact]
        public void ObjectIdColumnIsNeverAWriteTarget()
        {
            var lf = Plotted("5", "", Attrs("OBJECTID", "5"), displayField: null);
            Assert.Null(lf.CallsignField);
        }

        [Fact]
        public void PopupBuiltRemarksHaveNoSourceColumn()
        {
            var lf = new LayerFeature { Uid = "u", Callsign = "A", Remarks = "Status: Open\nOwner: B" };
            FeatureEdits.CaptureSource(lf, Attrs("OBJECTID", "1", "STATUS", "Open", "OWNER", "B"), "point", "OBJECTID", null, "");
            Assert.Null(lf.RemarksField);
        }

        [Fact]
        public void MissingObjectIdIsRecordedAsNull()
        {
            Assert.Null(Plotted("A", "", Attrs("NAME", "A")).ObjectId);
        }

        [Fact]
        public void ObjectIdFallsBackToConventionalColumnWhenMetadataMissing()
        {
            var lf = new LayerFeature { Uid = "u", Callsign = "A" };
            FeatureEdits.CaptureSource(lf, Attrs("FID", "9", "NAME", "A"), "point", null, null, "");
            Assert.Equal("9", lf.ObjectId);
        }

        // ── Plan ────────────────────────────────────────────────────────────────────

        [Fact]
        public void UnchangedMarkerPlansNothing()
        {
            var lf = Plotted("Alpha", "note", Attrs("OBJECTID", "1", "NAME", "Alpha", "tak_remarks", "note"));
            var plan = FeatureEdits.Plan(lf, new MarkerSnapshot
            {
                HasPosition = true, Lat = 40.0 + 1e-8, Lon = -88.0, Callsign = "Alpha", Remarks = "note\r\n",
            });
            Assert.False(plan.HasChanges);
            Assert.Empty(plan.NotSent);
        }

        [Fact]
        public void MovedPointAndRenamedMarkerArePlanned()
        {
            var lf = Plotted("Alpha", "note", Attrs("OBJECTID", "1", "NAME", "Alpha", "tak_remarks", "note"));
            var plan = FeatureEdits.Plan(lf, new MarkerSnapshot
            {
                HasPosition = true, Lat = 40.001, Lon = -88.002, Callsign = " Bravo ", Remarks = "updated",
            });
            Assert.True(plan.MovePosition);
            Assert.Equal(40.001, plan.NewLat);
            Assert.Equal(-88.002, plan.NewLon);
            Assert.Equal("NAME", plan.CallsignField);
            Assert.Equal("Bravo", plan.NewCallsign);
            Assert.Equal("tak_remarks", plan.RemarksField);
            Assert.Equal("updated", plan.NewRemarks);
        }

        [Fact]
        public void LineFeatureIsNotMovedAndSaysWhy()
        {
            var lf = Plotted("Route", "", Attrs("OBJECTID", "1", "NAME", "Route"), kind: "polyline");
            var plan = FeatureEdits.Plan(lf, new MarkerSnapshot { HasPosition = true, Lat = 41, Lon = -88 });
            Assert.False(plan.MovePosition);
            Assert.Single(plan.NotSent);
        }

        [Fact]
        public void NameChangeWithoutSourceColumnIsReportedNotSent()
        {
            var lf = Plotted("Feature-3", "", Attrs("OBJECTID", "1"));
            var plan = FeatureEdits.Plan(lf, new MarkerSnapshot { Callsign = "Bravo" });
            Assert.False(plan.HasChanges);
            Assert.Single(plan.NotSent);
        }

        [Fact]
        public void UnreadableMarkerPlansNothing()
        {
            var lf = Plotted("Alpha", "", Attrs("OBJECTID", "1", "NAME", "Alpha"));
            Assert.False(FeatureEdits.Plan(lf, new MarkerSnapshot()).HasChanges);
            Assert.False(FeatureEdits.Plan(lf, null).HasChanges);
        }

        [Fact]
        public void InvalidPositionIsIgnored()
        {
            var lf = Plotted("Alpha", "", Attrs("OBJECTID", "1", "NAME", "Alpha"));
            var plan = FeatureEdits.Plan(lf, new MarkerSnapshot { HasPosition = true, Lat = 95, Lon = 10 });
            Assert.False(plan.MovePosition);
        }

        // ── Payload ─────────────────────────────────────────────────────────────────

        [Fact]
        public void UpdatesCarryObjectIdChangedColumnsAndWgs84Point()
        {
            var plan = new FeatureEditPlan
            {
                MovePosition = true, NewLat = 40.5, NewLon = -88.25,
                CallsignField = "NAME", NewCallsign = "Bravo",
            };
            JArray updates = FeatureEdits.BuildUpdates("OBJECTID", 17, plan);
            var f = (JObject)Assert.Single(updates);
            Assert.Equal(17L, (long)f["attributes"]["OBJECTID"]);
            Assert.Equal("Bravo", (string)f["attributes"]["NAME"]);
            Assert.Null(f["attributes"]["tak_remarks"]);
            Assert.Equal(-88.25, (double)f["geometry"]["x"]);
            Assert.Equal(40.5, (double)f["geometry"]["y"]);
            Assert.Equal(4326, (int)f["geometry"]["spatialReference"]["wkid"]);
        }

        [Fact]
        public void AttributeOnlyUpdateHasNoGeometry()
        {
            var plan = new FeatureEditPlan { RemarksField = "tak_remarks", NewRemarks = "x" };
            var f = (JObject)Assert.Single(FeatureEdits.BuildUpdates("FID", 3, plan));
            Assert.Null(f["geometry"]);
            Assert.Equal(3L, (long)f["attributes"]["FID"]);
        }

        [Fact]
        public void EmptyPlanIsRefused()
        {
            Assert.Throws<System.ArgumentException>(() => FeatureEdits.BuildUpdates("OBJECTID", 1, new FeatureEditPlan()));
        }

        [Theory]
        [InlineData("17", true, 17L)]
        [InlineData(" 17 ", true, 17L)]
        [InlineData("17.0", true, 17L)]
        [InlineData("17.5", false, 0L)]
        [InlineData("", false, 0L)]
        [InlineData(null, false, 0L)]
        [InlineData("abc", false, 0L)]
        public void ObjectIdParsing(string text, bool ok, long expected)
        {
            long id;
            Assert.Equal(ok, FeatureEdits.TryParseObjectId(text, out id));
            if (ok) Assert.Equal(expected, id);
        }

        [Fact]
        public void UpdateResultIsRead()
        {
            Assert.Null(ArcGisFeatureService.ReadUpdateResult(
                JObject.Parse("{\"updateResults\":[{\"objectId\":17,\"success\":true}]}")));
            Assert.Contains("Field not found",
                ArcGisFeatureService.ReadUpdateResult(JObject.Parse(
                    "{\"updateResults\":[{\"success\":false,\"error\":{\"code\":1000,\"description\":\"Field not found\"}}]}")));
            Assert.NotNull(ArcGisFeatureService.ReadUpdateResult(JObject.Parse("{}")));
        }

        // ── Reading the marker (reflection) ─────────────────────────────────────────

        private sealed class FakePoint { public double Latitude { get; set; } public double Longitude { get; set; } }
        private sealed class FakeMarker
        {
            public FakePoint Position { get; set; }
            public string Title { get; set; }
            public string Remarks { get; set; }
        }
        private sealed class ThrowingMarker { public FakePoint Position => throw new System.ObjectDisposedException("m"); }

        [Fact]
        public void ReadsPositionNameAndRemarksByPropertyName()
        {
            var snap = FeatureEdits.ReadMarker(new FakeMarker
            {
                Position = new FakePoint { Latitude = 40.1, Longitude = -88.1 }, Title = "Bravo", Remarks = "r",
            });
            Assert.True(snap.HasPosition);
            Assert.Equal(40.1, snap.Lat);
            Assert.Equal(-88.1, snap.Lon);
            Assert.Equal("Bravo", snap.Callsign);
            Assert.Equal("r", snap.Remarks);
        }

        [Fact]
        public void UnknownShapesReadAsUnknown()
        {
            Assert.False(FeatureEdits.ReadMarker(null).HasPosition);
            var snap = FeatureEdits.ReadMarker(new object());
            Assert.False(snap.HasPosition);
            Assert.Null(snap.Callsign);
            Assert.False(FeatureEdits.ReadMarker(new ThrowingMarker()).HasPosition);
        }

        [Fact]
        public void DescribeListsChangesAndOmissions()
        {
            var plan = new FeatureEditPlan { MovePosition = true, NewLat = 1, NewLon = 2 };
            plan.NotSent.Add("the new name: reason.");
            string text = plan.Describe("Hydrants", "H-1");
            Assert.Contains("Hydrants", text);
            Assert.Contains("H-1", text);
            Assert.Contains("Not sent", text);
        }
    }
}
