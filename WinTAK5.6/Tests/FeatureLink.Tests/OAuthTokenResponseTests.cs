using System;
using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>What a token-endpoint answer means: tokens, a dead session, or some other failure.
    /// Only a dead session may sign the user out.</summary>
    public class OAuthTokenResponseTests
    {
        [Theory]
        [InlineData(200, "{\"error\":{\"code\":498,\"message\":\"Invalid token\",\"details\":[]}}")]
        [InlineData(200, "{\"error\":{\"code\":400,\"error\":\"invalid_request\",\"error_description\":\"Invalid refresh_token\",\"message\":\"Invalid refresh_token\",\"details\":[]}}")]
        [InlineData(400, "{\"error\":{\"code\":400,\"message\":\"The refresh token is not valid\",\"error\":\"invalid_grant\"}}")]
        [InlineData(200, "{\"error\":\"invalid_grant\",\"error_description\":\"expired\"}")]
        [InlineData(400, "{\"error\":\"invalid_grant\"}")]
        public void A_dead_refresh_token_is_an_expired_session(int status, string json)
        {
            var ex = Assert.Throws<OAuthErrorException>(() => ArcGisOAuth.ParseTokenResponse(status, "x", json));
            Assert.True(ex.SessionExpired);
            Assert.DoesNotContain("not JSON", ex.Message);
        }

        [Theory]
        [InlineData("{\"error\":{\"code\":400,\"error\":\"invalid_client_id\",\"message\":\"Invalid client_id\"}}")]
        [InlineData("{\"error\":{\"code\":500,\"message\":\"Unable to generate token.\"}}")]
        [InlineData("{\"error\":{}}")]
        [InlineData("{\"error\":\"temporarily_unavailable\"}")]
        public void Other_errors_keep_the_session(string json)
        {
            var ex = Assert.Throws<OAuthErrorException>(() => ArcGisOAuth.ParseTokenResponse(200, "OK", json));
            Assert.False(ex.SessionExpired);
        }

        [Theory]
        [InlineData(502, "<html>Bad gateway</html>", "HTTP 502")]
        [InlineData(200, "<html>Sign in to this Wi-Fi</html>", "not JSON")]
        [InlineData(200, "{}", "no access token")]
        public void Answers_that_are_not_from_the_token_endpoint_say_so(int status, string body, string expected)
        {
            var ex = Assert.Throws<InvalidOperationException>(() => ArcGisOAuth.ParseTokenResponse(status, "x", body));
            Assert.Contains(expected, ex.Message);
        }

        [Fact]
        public void Tokens_are_read()
        {
            var t = ArcGisOAuth.ParseTokenResponse(200, "OK",
                "{\"access_token\":\"made-up\",\"expires_in\":1800,\"username\":\"someone\"}");
            Assert.Equal("made-up", t.AccessToken);
            Assert.Equal(1800, t.ExpiresInSeconds);
            Assert.Null(t.RefreshToken);
        }
    }
}
