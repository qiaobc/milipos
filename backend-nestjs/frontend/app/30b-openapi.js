/* ===== 拆分片段：30b-openapi.js =====
   本段：系统设置 →「开放接口」页面逻辑（第三方应用登记 + 调用日志）
   说明：与同目录其它片段共享 setup() 同一个闭包，不是 ES 模块，末尾不写 import/export。
        片段按文件名前缀顺序拼接，30b 排在 31-expose-and-mount 之前，
        页面用到的状态与函数要在 31 里登记，否则模板取不到。
   管什么：open_app（应用登记：授权门店/授权能力/白名单/限流/启停）、
        open_call_log（谁调了哪个接口、返回码、耗时）。
   调试口径：新密钥明文只回一次，关掉弹窗就再也看不到，这是故意的。 */

    // ---------------- 开放接口：状态 ----------------
    const oaTab = ref('apps');                 // apps=应用列表，logs=调用日志
    const oaApps = ref([]);
    const oaTotal = ref(0);
    const oaPage = ref(1);
    const oaSize = ref(20);
    const oaKw = ref('');
    const oaStatus = ref('');                  // ''=全部 1=启用 0=停用
    const oaLoading = ref(false);
    // 能力清单（后端 /open-admin/scopes 下发，勾选框用它渲染，避免前后端两套写法）
    const oaScopes = ref([]);
    // 限流默认值（同一个接口下发 defaults，新增应用时预填；拿不到就用兜底值，不影响保存）
    const oaDefaults = reactive({ ratePerMin: 120, ratePerSec: 1.2, rowsPerHour: 30000 });
    // 新增 / 编辑弹窗
    const oaFormOpen = ref(false);
    const oaFormBusy = ref(false);
    const oaForm = reactive({
      id: 0, appName: '', stores: [], scopes: [], notifyUrl: '',
      ipWhitelist: '', ratePerMin: 120, ratePerSec: 1.2, rowsPerHour: 30000, status: 1, remark: '',
    });
    // 一次性密钥展示（新增完 / 重置完才有内容，关掉即销毁）
    const oaSecretBox = reactive({ open: false, appId: '', appSecret: '' });
    // 调用日志
    const oaLogs = ref([]);
    const oaLogTotal = ref(0);
    const oaLogPage = ref(1);
    const oaLogSize = ref(20);
    const oaLogAppId = ref('');
    const oaLogFrom = ref('');
    const oaLogTo = ref('');
    const oaLogCode = ref('');                 // ''=全部 0=成功 其余=失败码

    /** 进页面：先拿能力清单，再拉第一页应用 */
    function initOpenApi() {
      loadOaScopes();
      loadOaApps(1);
    }

    /** 能力清单；失败不打断页面（勾选框空着也能建应用，只是看不到中文名） */
    async function loadOaScopes() {
      try {
        const d = await request('/open-admin/scopes');
        oaScopes.value = d.records || [];
        // 限流默认值以后端为准：前端能改，但不该自己拍一套数
        const def = d.defaults || {};
        if (Number(def.ratePerMin) > 0) oaDefaults.ratePerMin = Number(def.ratePerMin);
        if (Number(def.ratePerSec) > 0) oaDefaults.ratePerSec = Number(def.ratePerSec);
        if (Number(def.rowsPerHour) > 0) oaDefaults.rowsPerHour = Number(def.rowsPerHour);
      } catch (e) {
        oaScopes.value = [];
      }
    }

    /** 应用列表 */
    async function loadOaApps(p) {
      if (p) oaPage.value = p;
      oaLoading.value = true;
      try {
        const q = new URLSearchParams({ page: oaPage.value, size: oaSize.value });
        if (oaKw.value.trim()) q.set('keyword', oaKw.value.trim());
        if (oaStatus.value !== '') q.set('status', oaStatus.value);
        const d = await request('/open-admin/apps?' + q.toString());
        oaApps.value = d.records || [];
        oaTotal.value = Number(d.total) || 0;
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        oaLoading.value = false;
      }
    }

    /** 新增：清空表单 */
    function oaOpenCreate() {
      oaForm.id = 0;
      oaForm.appName = '';
      oaForm.stores = [];
      oaForm.scopes = [];
      oaForm.notifyUrl = '';
      oaForm.ipWhitelist = '';
      oaForm.ratePerMin = oaDefaults.ratePerMin;
      oaForm.ratePerSec = oaDefaults.ratePerSec;
      oaForm.rowsPerHour = oaDefaults.rowsPerHour;
      oaForm.status = 1;
      oaForm.remark = '';
      oaFormOpen.value = true;
    }

    /** 编辑：app_id 不可改（对接方已经写在自己代码里），所以弹窗里只读展示 */
    function oaOpenEdit(row) {
      oaForm.id = Number(row.id);
      oaForm.appName = row.appName || '';
      oaForm.stores = Array.isArray(row.stores) ? row.stores.map(Number) : [];
      oaForm.scopes = Array.isArray(row.scopes) ? row.scopes.slice() : [];
      oaForm.notifyUrl = row.notifyUrl || '';
      oaForm.ipWhitelist = row.ipWhitelist || '';
      oaForm.ratePerMin = Number(row.ratePerMin) || oaDefaults.ratePerMin;
      // 0 是「不限」，不能写 || 兜底，否则一存就把「不限」改回默认值
      oaForm.ratePerSec = row.ratePerSec == null ? oaDefaults.ratePerSec : Number(row.ratePerSec);
      oaForm.rowsPerHour = row.rowsPerHour == null ? oaDefaults.rowsPerHour : Number(row.rowsPerHour);
      oaForm.status = Number(row.status) === 1 ? 1 : 0;
      oaForm.remark = row.remark || '';
      oaFormOpen.value = true;
    }

    /** 保存：id=0 走新增（回一次性密钥），否则走编辑 */
    async function oaSave() {
      if (!oaForm.appName.trim()) { showToast('请填写应用名称', 'error'); return; }
      oaFormBusy.value = true;
      try {
        const body = {
          appName: oaForm.appName.trim(),
          // 授权门店传数组：后端按逗号串存；空数组 = 授权全部门店（页面也这么提示）
          stores: oaForm.stores,
          scopes: oaForm.scopes,
          notifyUrl: oaForm.notifyUrl.trim(),
          ipWhitelist: oaForm.ipWhitelist.trim(),
          ratePerMin: Number(oaForm.ratePerMin) || oaDefaults.ratePerMin,
          // 空输入（用户删干净没填）才回落默认值；填 0 就是要「关掉这一层」，必须原样传
          ratePerSec: oaForm.ratePerSec === '' || oaForm.ratePerSec == null
            ? oaDefaults.ratePerSec : Number(oaForm.ratePerSec),
          rowsPerHour: oaForm.rowsPerHour === '' || oaForm.rowsPerHour == null
            ? oaDefaults.rowsPerHour : Number(oaForm.rowsPerHour),
          status: Number(oaForm.status),
          remark: oaForm.remark.trim(),
        };
        if (oaForm.id) {
          await request('/open-admin/apps/' + oaForm.id, { method: 'PUT', body: JSON.stringify(body) });
          showToast('已保存', 'success');
        } else {
          const d = await request('/open-admin/apps', { method: 'POST', body: JSON.stringify(body) });
          // 明文密钥只有这一次机会，直接弹出来让人复制
          oaSecretBox.appId = d.appId || '';
          oaSecretBox.appSecret = d.appSecret || '';
          oaSecretBox.open = true;
          showToast('应用已创建', 'success');
        }
        oaFormOpen.value = false;
        await loadOaApps(oaForm.id ? oaPage.value : 1);
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        oaFormBusy.value = false;
      }
    }

    /** 启停：停用后第三方立刻 2002，缓存 30 秒内也会失效（后端主动清） */
    async function oaToggle(row) {
      const next = Number(row.status) === 1 ? 0 : 1;
      const tip = next === 0
        ? '停用后该应用调用会立刻被拒绝（返回「该应用已停用」），确认停用？'
        : '确认启用该应用？';
      // 坑：原生 confirm 在嵌入式浏览器会被吞，等于直接跳过确认；统一走站内确认框
      if (!await uiConfirm(tip, { title: next === 0 ? '停用应用' : '启用应用', confirmText: next === 0 ? '停用' : '启用', cancelText: '取消' })) return;
      try {
        await request('/open-admin/apps/' + row.id + '/status', { method: 'POST', body: JSON.stringify({ status: next }) });
        showToast(next === 1 ? '已启用' : '已停用', 'success');
        await loadOaApps(oaPage.value);
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 重置密钥：旧密钥立即失效，第三方会全部调用失败，必须说清楚再确认 */
    async function oaResetSecret(row) {
      if (!await uiConfirm('重置后旧密钥立即失效，对方所有调用会返回签名失败。\n\n新密钥只显示这一次，请确认已准备好同步给对方。',
        { title: '重置应用密钥', confirmText: '重置密钥', cancelText: '取消' })) return;
      try {
        const d = await request('/open-admin/apps/' + row.id + '/secret', { method: 'POST' });
        oaSecretBox.appId = d.appId || '';
        oaSecretBox.appSecret = d.appSecret || '';
        oaSecretBox.open = true;
        await loadOaApps(oaPage.value);
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 删除：只允许删停用的（后端也会拦），页面先提示 */
    async function oaRemove(row) {
      if (Number(row.status) !== 0) { showToast('请先停用再删除，避免对接中的第三方直接断掉', 'error'); return; }
      if (!await uiConfirm('删除应用「' + row.appName + '」？删除后 app_id 与密钥作废，调用日志保留。',
        { title: '删除应用', confirmText: '删除', cancelText: '取消' })) return;
      try {
        await request('/open-admin/apps/' + row.id + '/remove', { method: 'POST' });
        showToast('已删除', 'success');
        await loadOaApps(oaPage.value);
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 关掉密钥弹窗 = 密钥从此不可见（库里只有密文） */
    function oaCloseSecret() {
      oaSecretBox.open = false;
      oaSecretBox.appId = '';
      oaSecretBox.appSecret = '';
    }

    /** 复制密钥：老内核没有 navigator.clipboard，退回临时 textarea + execCommand */
    function oaCopySecret() {
      const text = oaSecretBox.appSecret;
      if (!text) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          () => showToast('已复制到剪贴板', 'success'),
          () => showToast('复制失败，请手动选中复制', 'error'),
        );
        return;
      }
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        showToast('已复制到剪贴板', 'success');
      } catch (e) {
        showToast('复制失败，请手动选中复制', 'error');
      }
    }

    /** 切页签：第一次进日志页才拉数据，不白跑一次查询 */
    function oaSwitchTab(k) {
      oaTab.value = k;
      if (k === 'logs' && !oaLogs.value.length) loadOaLogs(1);
      // 外卖页签进来默认看接单记录，映射列表等切到那一栏再拉
      if (k === 'takeaway' && !twRows.value.length) loadTwOrders(1);
    }

    /** 调用日志 */
    async function loadOaLogs(p) {
      if (p) oaLogPage.value = p;
      try {
        const q = new URLSearchParams({ page: oaLogPage.value, size: oaLogSize.value });
        if (oaLogAppId.value.trim()) q.set('appId', oaLogAppId.value.trim());
        if (oaLogFrom.value) q.set('dateFrom', oaLogFrom.value);
        if (oaLogTo.value) q.set('dateTo', oaLogTo.value);
        if (oaLogCode.value !== '') q.set('bizCode', oaLogCode.value);
        const d = await request('/open-admin/logs?' + q.toString());
        oaLogs.value = d.records || [];
        oaLogTotal.value = Number(d.total) || 0;
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 门店 id → 名称（授权门店在列表里显示成中文；找不到就显示 #id，别让人以为是空的） */
    function oaStoreName(id) {
      const hit = (currentStoreOptions.value || []).find((s) => Number(s.id) === Number(id));
      return hit ? (hit.displayName || hit.name || '#' + id) : '#' + id;
    }

    /** 调用日志的返回码 → 中文：看一眼就知道是签名问题还是权限问题 */
    function oaCodeText(code) {
      const n = Number(code) || 0;
      if (n === 0) return '成功';
      if (n === 1001) return '参数错误';
      if (n === 2001) return '应用无效';
      if (n === 2002) return '被拒绝';
      if (n === 2004) return '被限流';
      if (n === 9003) return '签名失败';
      return '异常 ' + n;
    }

    // ---------------- 外卖对接：状态 ----------------
    // 一块页面两件事：看平台推了什么单（接单记录）、条码对不上时配映射（菜品映射）。
    const twTab = ref('orders');               // orders=接单记录，maps=菜品映射
    // 接单记录
    const twPlatform = ref('');                // ''=全部，其余为平台代码
    const twStatus = ref('');                  // ''=全部 1=已落单 2=待处理 3=失败
    const twKeyword = ref('');
    const twRows = ref([]);
    const twTotal = ref(0);
    const twPage = ref(1);
    const twSize = ref(20);
    // 菜品映射
    const twMapPlatform = ref('');
    const twMapKeyword = ref('');
    const twMaps = ref([]);
    const twMapTotal = ref(0);
    const twMapPage = ref(1);
    const twMapSize = ref(20);
    // 新增映射弹窗 + 本地商品挑选
    const twMapOpen = ref(false);
    const twMapBusy = ref(false);
    const twMapForm = reactive({
      platform: 'MEITUAN', extItemCode: '', extItemName: '', localProductId: 0, productName: '', remark: '',
    });
    const twProdKw = ref('');
    const twProdRows = ref([]);
    const twProdBusy = ref(false);

    /** 切页签：第一次进哪一页才拉哪一页的数据，不白跑查询 */
    function twSwitchTab(k) {
      twTab.value = k;
      if (k === 'orders' && !twRows.value.length) loadTwOrders(1);
      if (k === 'maps' && !twMaps.value.length) loadTwMaps(1);
    }

    /** 平台代码 → 中文（和订单页的来源列一致，别出现两套叫法） */
    function twPlatformText(code) {
      const k = String(code || '').toUpperCase();
      if (k === 'MEITUAN') return '美团外卖';
      if (k === 'DOUYIN') return '抖音外卖';
      if (k === 'ELEME') return '饿了么';
      if (k === 'TAKEAWAY') return '外卖（其他）';
      return k || '—';
    }

    /** 接单状态 → 中文：1 已落单（真开了单收了钱）/ 2 待处理（缺映射）/ 3 失败（报文或金额有问题） */
    function twStatusText(s) {
      const n = Number(s) || 0;
      if (n === 1) return '已落单';
      if (n === 2) return '待处理';
      if (n === 3) return '失败';
      return '未知';
    }
    /** 状态徽标配色：已落单绿系、待处理橙色（要人去配映射）、失败红色 */
    function twStatusClass(s) {
      const n = Number(s) || 0;
      if (n === 1) return 'st-2';
      if (n === 2) return 'st-1';
      return 'st-3';
    }

    /** 接单记录 */
    async function loadTwOrders(p) {
      if (p) twPage.value = p;
      try {
        const q = new URLSearchParams({ page: twPage.value, size: twSize.value });
        if (twPlatform.value) q.set('platform', twPlatform.value);
        if (twStatus.value !== '') q.set('status', twStatus.value);
        if (twKeyword.value.trim()) q.set('keyword', twKeyword.value.trim());
        const d = await request('/open-admin/takeaway/orders?' + q.toString());
        twRows.value = d.records || [];
        twTotal.value = Number(d.total) || 0;
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 菜品映射列表 */
    async function loadTwMaps(p) {
      if (p) twMapPage.value = p;
      try {
        const q = new URLSearchParams({ page: twMapPage.value, size: twMapSize.value });
        if (twMapPlatform.value) q.set('platform', twMapPlatform.value);
        if (twMapKeyword.value.trim()) q.set('keyword', twMapKeyword.value.trim());
        const d = await request('/open-admin/takeaway/maps?' + q.toString());
        twMaps.value = d.records || [];
        twMapTotal.value = Number(d.total) || 0;
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

    /** 待处理单重试：映射配好后点一下，走的是同一套收单逻辑，成功了会自动刷新列表 */
    async function twRetry(row) {
      // 坑：重试会把订单真正收进来，确认框换站内框，避免原生 confirm 被吞后跳过确认
      if (!await uiConfirm('重新处理这单「' + row.ext_order_no + '」？',
        { title: '重新处理订单', confirmText: '重新处理', cancelText: '取消' })) return;
      try {
        const d = await request('/open-admin/takeaway/orders/' + row.id + '/retry', { method: 'POST', body: JSON.stringify({ appId: row.app_id }) });
        showToast('已落单：' + (d.localOrderNo || ''), 'success');
        loadTwOrders(twPage.value);
      } catch (e) {
        showToast(e.message, 'error');
        loadTwOrders(twPage.value);
      }
    }

    /** 打开新增映射弹窗（每次都清空，避免带着上一条的商品误存） */
    function twOpenMap() {
      twMapForm.platform = twMapPlatform.value || 'MEITUAN';
      twMapForm.extItemCode = '';
      twMapForm.extItemName = '';
      twMapForm.localProductId = 0;
      twMapForm.productName = '';
      twMapForm.remark = '';
      twProdKw.value = '';
      twProdRows.value = [];
      twMapOpen.value = true;
    }

    /** 查本地商品：条码或名称，取前 20 条给人挑 */
    async function twSearchProduct() {
      const kw = twProdKw.value.trim();
      if (!kw) { showToast('先填本地商品条码或名称', 'error'); return; }
      twProdBusy.value = true;
      try {
        const d = await request('/products?keyword=' + encodeURIComponent(kw) + '&page=1&size=20');
        twProdRows.value = d.records || [];
        if (!twProdRows.value.length) showToast('没查到商品，换个条码或名称试试', 'error');
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        twProdBusy.value = false;
      }
    }

    /** 选中一个商品，收起候选列表 */
    function twPickProduct(p) {
      twMapForm.localProductId = Number(p.id) || 0;
      twMapForm.productName = p.name || '';
      if (!twMapForm.extItemName) twMapForm.extItemName = '';
      twProdRows.value = [];
    }

    /** 保存映射 */
    async function twSaveMap() {
      if (!twMapForm.extItemCode.trim()) { showToast('请填写平台菜品码', 'error'); return; }
      if (!twMapForm.localProductId) { showToast('请先查一下并选中本地商品', 'error'); return; }
      twMapBusy.value = true;
      try {
        const d = await request('/open-admin/takeaway/maps', {
          method: 'POST',
          body: JSON.stringify({
            platform: twMapForm.platform,
            extItemCode: twMapForm.extItemCode.trim(),
            extItemName: twMapForm.extItemName.trim(),
            localProductId: twMapForm.localProductId,
            remark: twMapForm.remark.trim(),
          }),
        });
        showToast('已对应到「' + (d.productName || '本地商品') + '」', 'success');
        twMapOpen.value = false;
        loadTwMaps(1);
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        twMapBusy.value = false;
      }
    }

    /** 删除映射：只删对应关系，不动商品档案 */
    async function twRemoveMap(row) {
      if (!await uiConfirm('删除「' + (row.ext_item_name || row.ext_item_code) + '」的映射？删掉后这单会重新进待处理。',
        { title: '删除商品映射', confirmText: '删除', cancelText: '取消' })) return;
      try {
        await request('/open-admin/takeaway/maps/' + row.id + '/remove', { method: 'POST' });
        showToast('已删除', 'success');
        loadTwMaps(twMapPage.value);
      } catch (e) {
        showToast(e.message, 'error');
      }
    }

