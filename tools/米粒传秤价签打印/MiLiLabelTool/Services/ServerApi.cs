using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using MiLiLabelTool.Models;

namespace MiLiLabelTool.Services
{
    /// <summary>
    /// 后台对接：登录换 token、按调价单号取传秤/价签商品、全量同步生鲜商品。
    /// 后台地址与账号存在本机 settings 表里；token 失效自动用存的账号重登一次。
    /// </summary>
    public static class ServerApi
    {
        private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };

        public static string BaseUrl => (Store.Get("server_url", "") ?? "").Trim().TrimEnd('/');
        public static bool HasServer => BaseUrl.Length > 0;
        public static string Token
        {
            get => Store.Get("server_token", "");
            set => Store.Set("server_token", value ?? "");
        }

        private static void WithAuth(HttpRequestMessage req)
        {
            var t = Token;
            if (!string.IsNullOrEmpty(t)) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", t);
            var storeId = Store.Get("server_store_id", "");
            if (!string.IsNullOrEmpty(storeId)) req.Headers.TryAddWithoutValidation("X-Store-Id", storeId);
        }

        /// <summary>账号密码登录，成功返回空串，失败返回原因</summary>
        public static async Task<string> LoginAsync(string user, string pwd)
        {
            if (!HasServer) return "还没填后台服务器地址";
            try
            {
                var body = JsonSerializer.Serialize(new { username = user, password = pwd });
                using var req = new HttpRequestMessage(HttpMethod.Post, BaseUrl + "/api/auth/login")
                {
                    Content = new StringContent(body, Encoding.UTF8, "application/json"),
                };
                using var resp = await Http.SendAsync(req);
                var text = await resp.Content.ReadAsStringAsync();
                if (!resp.IsSuccessStatusCode) return $"后台返回 {(int)resp.StatusCode}";
                using var doc = JsonDocument.Parse(text);
                var root = doc.RootElement;
                if (root.TryGetProperty("code", out var code) && code.GetInt32() != 0)
                    return root.TryGetProperty("message", out var m) ? m.GetString() ?? "登录失败" : "登录失败";
                if (!root.TryGetProperty("data", out var data) || !data.TryGetProperty("token", out var tk))
                    return "后台没有返回 token";
                Token = tk.GetString() ?? "";
                Store.Set("server_user", user);
                Store.Set("server_pwd", pwd);
                if (data.TryGetProperty("storeId", out var sid) && sid.ValueKind == JsonValueKind.Number)
                    Store.Set("server_store_id", sid.GetInt32() > 0 ? sid.GetInt32().ToString() : "");
                return "";
            }
            catch (Exception ex)
            {
                return "连不上后台：" + ex.Message;
            }
        }

        /// <summary>没 token 或过期就用存下来的账号重登</summary>
        private static async Task<bool> EnsureLoginAsync()
        {
            if (!string.IsNullOrEmpty(Token)) return true;
            var u = Store.Get("server_user", "");
            var p = Store.Get("server_pwd", "");
            if (u.Length == 0) return false;
            return string.IsNullOrEmpty(await LoginAsync(u, p));
        }

        private static async Task<T?> GetAsync<T>(string path, bool retried = false)
        {
            if (!HasServer) return default;
            if (!await EnsureLoginAsync()) return default;
            using var req = new HttpRequestMessage(HttpMethod.Get, BaseUrl + path);
            WithAuth(req);
            using var resp = await Http.SendAsync(req);
            if (resp.StatusCode == System.Net.HttpStatusCode.Unauthorized && !retried)
            {
                Token = "";
                return await GetAsync<T>(path, true);
            }
            if (!resp.IsSuccessStatusCode) return default;
            var text = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;
            JsonElement data = root;
            if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("data", out var d)) data = d;
            return JsonSerializer.Deserialize<T>(data.GetRawText(), LabelElement.JsonOpts);
        }

        /// <summary>按调价单号取传秤 / 价签商品</summary>
        public static Task<List<LabelData>?> DocItemsAsync(string no) =>
            GetAsync<List<LabelData>>("/api/price-changes/scale-items/by-no/" + Uri.EscapeDataString(no));

        /// <summary>全量生鲜商品（称重 + 计件）</summary>
        public static Task<List<LabelData>?> FreshItemsAsync() =>
            GetAsync<List<LabelData>>("/api/products/scale-list");
    }
}
