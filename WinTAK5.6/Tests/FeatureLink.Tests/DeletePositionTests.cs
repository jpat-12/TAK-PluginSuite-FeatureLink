using System;
using System.Net.Http;
using System.Threading.Tasks;
using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    public class DeletePositionTests
    {
        private const string Layer = "https://services.arcgis.com/x/arcgis/rest/services/P/FeatureServer/0";

        [Fact]
        public async Task DeletesOnlyThisDevicesRows()
        {
            string body = null;
            var stub = new StubHandler().Enqueue(request =>
            {
                body = request.Content.ReadAsStringAsync().Result;
                return new HttpResponseMessage
                {
                    Content = new StringContent("{\"deleteResults\":[{\"objectId\":1,\"success\":true},{\"objectId\":2,\"success\":true}]}")
                };
            });
            Assert.Equal(2, await new ArcGisFeatureService(stub).DeletePliFeaturesAsync(Layer, "t", "O'Brien"));
            Assert.EndsWith("/FeatureServer/0/deleteFeatures", stub.RequestUris[0]);
            Assert.Equal("where=uid = 'O''Brien'&f=json", Uri.UnescapeDataString(body.Replace('+', ' ')));
        }

        [Theory]
        [InlineData("{\"error\":{\"code\":400,\"message\":\"Delete is not allowed\"}}")]
        [InlineData("{\"deleteResults\":[{\"objectId\":1,\"success\":false,\"error\":{\"code\":1,\"description\":\"Delete is not allowed\"}}]}")]
        public async Task SaysWhyWhenTheLayerRefuses(string answer)
        {
            var ex = await Assert.ThrowsAsync<ArcGisServiceException>(() =>
                new ArcGisFeatureService(new StubHandler().Enqueue(answer)).DeletePliFeaturesAsync(Layer, "t", "u"));
            Assert.Contains("Delete is not allowed", ex.Message + ex.Details);
        }

        [Theory]
        [InlineData(null)]
        [InlineData(" ")]
        public async Task NeverDeletesWithoutADeviceId(string uid) =>
            await Assert.ThrowsAsync<ArgumentException>(() =>
                new ArcGisFeatureService(new StubHandler()).DeletePliFeaturesAsync(Layer, "t", uid));
    }
}
