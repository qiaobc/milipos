/* ===== 拆分片段：22-system-users-log.js =====
   本段：用户与角色权限、操作日志、账号安全体检、日志中心、支付核对
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 系统管理：用户 / 角色权限 / 操作日志 ----------
    const usersTab = ref('users');
    // 用户列表
    const userRows = ref([]); const userTotal = ref(0);
    const userPage = ref(1); const userSize = ref(20); const userKeyword = ref('');
    const userModal = ref(false); const userEditing = ref(0);
    // 人员类型 / 屏蔽价格：照竞品「用户信息」的参数口径
    const personTypeOptions = [
      { value: 'operator', label: '操作员' }, { value: 'salesman', label: '业务员（营业员）' },
      { value: 'cashier', label: '收银员' }, { value: 'supervisor', label: '督导' },
      { value: 'picker', label: '拣货员' }, { value: 'delivery', label: '配送员' },
      { value: 'buyer', label: '采购员' },
    ];
    const hidePriceOptions = [
      { value: 'cost', label: '成本价' }, { value: 'wholesale', label: '批发价' }, { value: 'delivery', label: '配送价' },
    ];
    // 新建用户的空表单
    function emptyUserForm() {
      return {
        username: '', password: '', realName: '', phone: '', contactPhone: '', userCode: '',
        storeId: '', department: '', duty: '', address: '',
        personTypes: [], hidePrices: [], colPublic: false,
        roleIds: [], status: 1,
        dataScope: 2, scopeStoreIds: [], salesmanScope: 1, scopeSalesmanIds: [],
        scopeSupplierIds: [], scopeCategoryIds: [],
        purchaseLimitOn: false, purchasePriceUpLimit: 0,
        freshLimitOn: false, freshPriceUpLimit: 0,
        wholesaleLimitOn: false, wholesalePriceDownLimit: 0,
        cashierFollowRole: true, cashierPerms: [], cashierPermDirty: false,
        deliveryAllStores: true, deliveryStoreIds: [],
      };
    }
    const userForm = reactive(emptyUserForm());
    // 授权信息页签 + 收银员权限清单（后台按人勾选，下发到收银台控制按钮）
    const authTab = ref('data');
    const cashierPermGroups = ref([]);
    const cashierPermTotal = ref(0);
    let cashierPermLoaded = false;
    // 把收银员权限分组里的全部权限码拍平
    function allCashierKeys() {
      const all = [];
      cashierPermGroups.value.forEach((g) => (g.items || []).forEach((it) => all.push(it.key)));
      return all;
    }
    // 取收银员权限勾选清单（只取一次，force 才重取）
    async function loadCashierPerms(force) {
      if (cashierPermLoaded && !force) return;
      try {
        const d = await request('/system/cashier-perms');
        const groups = (d && d.groups) || [];
        cashierPermGroups.value = groups;
        cashierPermTotal.value = groups.reduce((n, g) => n + ((g.items && g.items.length) || 0), 0);
        cashierPermLoaded = true;
      } catch (e) { /* 拉不到不影响保存其他字段 */ }
    }
    // 顶部「全选」：受控复选框，勾了=72 项全勾
    const allCashierChecked = computed(() => {
      const picked = userForm.cashierPerms || [];
      return cashierPermTotal.value > 0 && picked.length >= cashierPermTotal.value;
    });
    // 收银权限全选/全不选，并标记已改动
    function toggleAllCashier(ev) {
      userForm.cashierPerms = ev.target.checked ? allCashierKeys() : [];
      markCashierDirty();
    }
    // 标记收银权限已被手动改过（保存时才会按勾选下发）
    function markCashierDirty() { userForm.cashierPermDirty = true; }
    // 独立配置过（数组）才按勾选下发；没动过就沿用角色（存 NULL）
    function cashierPermsForSave() {
      if (!userForm.cashierPermDirty && userForm.cashierFollowRole) return null;
      return (userForm.cashierPerms || []).slice();
    }
    // 权限复制 + 授权信息里可选的对象
    const userCopyModal = ref(false); const userCopySourceId = ref(0);
    const userOptionUsers = ref([]); const userOptionSuppliers = ref([]); const userOptionCategories = ref([]);
    let userOptionsLoaded = false;
    // 取用户表单要用的选项（供应商、类别、门店等）
    async function loadUserOptions(force) {
      if (userOptionsLoaded && !force) return;
      try {
        const [us, sp, cats] = await Promise.all([
          request('/system/users?page=1&size=500'),
          request('/suppliers').catch(() => []),
          request('/product-categories/options').catch(() => []),
        ]);
        userOptionUsers.value = (us && us.records) ? us.records : (Array.isArray(us) ? us : []);
        const spList = Array.isArray(sp) ? sp : ((sp && sp.records) || []);
        userOptionSuppliers.value = spList.map((s) => ({ id: Number(s.id), name: s.name }));
        const catList = Array.isArray(cats) ? cats : ((cats && cats.records) || []);
        userOptionCategories.value = catList.map((c) => ({ id: Number(c.id), name: c.name, path: c.path, code: c.code }));
        userOptionsLoaded = true;
      } catch (e) { /* 选项拉不到不影响保存账号本身 */ }
    }
    // 授权对象选择器：供应商/商品类别/机构/业务员可能有上万条，绝不平铺渲染
    const PICK_DEFS = {
      supplier: { title: '选择供应商', field: 'scopeSupplierIds' },
      category: { title: '选择商品类别', field: 'scopeCategoryIds' },
      store: { title: '选择机构', field: 'scopeStoreIds' },
      salesman: { title: '选择业务员', field: 'scopeSalesmanIds' },
    };
    const PICK_PAGE_SIZE = 200;
    const pick = reactive({ open: false, type: '', title: '', keyword: '', page: 1, selected: [], options: [] });
    // 按类型取数据权限的候选列表
    function pickOptionsOf(type) {
      if (type === 'supplier') return userOptionSuppliers.value || [];
      if (type === 'category') return (userOptionCategories.value || []).map((c) => ({ id: Number(c.id), name: c.path || c.name, code: c.code }));
      if (type === 'store') return (currentStoreOptions.value || []).map((s) => ({ id: Number(s.id), name: s.name, code: s.code }));
      if (type === 'salesman') return (userOptionUsers.value || []).map((u) => ({ id: Number(u.id), name: u.realName || u.username, code: u.userCode }));
      return [];
    }
    // 按类型与 id 取名称，取不到显示 #id
    function pickNameOf(type, id) {
      const hit = pickOptionsOf(type).find((o) => Number(o.id) === Number(id));
      return hit ? hit.name : ('#' + id);
    }
    // 数据权限的已选摘要文案
    function pickSummary(type) {
      const def = PICK_DEFS[type];
      if (!def) return '未选择';
      const ids = userForm[def.field] || [];
      if (!ids.length) return '未选（不限）';
      const names = ids.slice(0, 3).map((id) => pickNameOf(type, id)).join('、');
      return '已选 ' + ids.length + ' 项：' + names + (ids.length > 3 ? ' 等' : '');
    }
    // 打开数据权限选择弹窗
    function openPick(type) {
      const def = PICK_DEFS[type];
      if (!def) return;
      pick.type = type; pick.title = def.title; pick.keyword = ''; pick.page = 1;
      pick.options = pickOptionsOf(type).slice();
      pick.selected = (userForm[def.field] || []).map(Number);
      pick.open = true;
    }
    const pickFiltered = computed(() => {
      const kw = (pick.keyword || '').trim().toLowerCase();
      if (!kw) return pick.options;
      return pick.options.filter((o) => String(o.name || '').toLowerCase().indexOf(kw) >= 0 || String(o.code || '').toLowerCase().indexOf(kw) >= 0);
    });
    const pickPages = computed(() => Math.max(1, Math.ceil(pickFiltered.value.length / PICK_PAGE_SIZE)));
    const pickPageList = computed(() => {
      const p = Math.min(Math.max(1, pick.page), pickPages.value);
      return pickFiltered.value.slice((p - 1) * PICK_PAGE_SIZE, p * PICK_PAGE_SIZE);
    });
    const pickAllChecked = computed(() => pickFiltered.value.length > 0 && pickFiltered.value.every((o) => pick.selected.indexOf(Number(o.id)) >= 0));
    // 选择器全选：把当前筛选出的项并进已选
    function togglePickAll(e) {
      const ids = pickFiltered.value.map((o) => Number(o.id));
      if (e.target.checked) {
        const set = new Set(pick.selected);
        ids.forEach((id) => set.add(id));
        pick.selected = Array.from(set);
      } else {
        const set = new Set(ids);
        pick.selected = pick.selected.filter((id) => !set.has(id));
      }
    }
    // 清空选择器里的已选
    function clearPick() { pick.selected = []; }
    // 确认选择器：写回用户表单并按 id 排序
    function commitPick() {
      const def = PICK_DEFS[pick.type];
      if (def) userForm[def.field] = pick.selected.slice().sort((a, b) => a - b);
      pick.open = false;
    }
    // 勾选才启用该比例，取消勾选即归零
    function toggleLimit(numKey, onKey) {
      if (!userForm[onKey]) userForm[numKey] = 0;
      else if (!Number(userForm[numKey])) userForm[numKey] = 10;
    }
    const pwdModal = ref(false); const pwdTarget = ref({}); const pwdValue = ref('');
    // 角色权限
    const roleRows = ref([]); const permTree = ref([]);
    const roleModal = ref(false); const roleEditing = ref({});
    const roleForm = reactive({ permissionIds: [], maxDiscountRate: 100, maxPriceChangeRate: 0, allowBelowCost: false });
    // 操作日志
    const logRows = ref([]); const logTotal = ref(0); const logPage = ref(1); const logSize = ref(20);
    const logModule = ref(''); const logKeyword = ref(''); const logDateFrom = ref(''); const logDateTo = ref('');

    // 分页取用户列表
    async function loadUsers(p) {
      if (p) userPage.value = p;
      try {
        const q = new URLSearchParams({ page: userPage.value, size: userSize.value });
        if (userKeyword.value) q.set('keyword', userKeyword.value);
        const d = await request('/system/users?' + q);
        userRows.value = d.records; userTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置用户筛选并回到第 1 页
    function resetUserFilter() { userKeyword.value = ''; loadUsers(1); }
    // 打开用户新增/编辑弹窗（编辑时回填角色与权限）
    function showUserModal(u) {
      userEditing.value = u ? u.id : 0;
      Object.assign(userForm, emptyUserForm());
      if (u) {
        const ids = (a) => (Array.isArray(a) ? a.slice() : []);
        Object.assign(userForm, {
          username: u.username, userCode: u.userCode || '', realName: u.realName || '',
          phone: u.phone || '', contactPhone: u.contactPhone || '',
          department: u.department || '', duty: u.duty || '', address: u.address || '',
          storeId: u.storeId == null ? '' : String(u.storeId),
          status: u.status, roleIds: (u.roles || []).map((r) => r.id),
          personTypes: ids(u.personTypes), hidePrices: ids(u.hidePrices), colPublic: !!u.colPublic,
          dataScope: u.dataScope || 2, scopeStoreIds: ids(u.scopeStoreIds),
          salesmanScope: u.salesmanScope || 1, scopeSalesmanIds: ids(u.scopeSalesmanIds),
          scopeSupplierIds: ids(u.scopeSupplierIds), scopeCategoryIds: ids(u.scopeCategoryIds),
          purchasePriceUpLimit: Number(u.purchasePriceUpLimit || 0),
          purchaseLimitOn: Number(u.purchasePriceUpLimit || 0) > 0,
          freshPriceUpLimit: Number(u.freshPriceUpLimit || 0),
          freshLimitOn: Number(u.freshPriceUpLimit || 0) > 0,
          wholesalePriceDownLimit: Number(u.wholesalePriceDownLimit || 0),
          wholesaleLimitOn: Number(u.wholesalePriceDownLimit || 0) > 0,
          cashierFollowRole: !Array.isArray(u.cashierPerms),
          cashierPerms: Array.isArray(u.cashierPerms) ? u.cashierPerms.slice() : [],
          cashierPermDirty: false,
          deliveryAllStores: !Array.isArray(u.deliveryStoreIds) || !u.deliveryStoreIds.length,
          deliveryStoreIds: Array.isArray(u.deliveryStoreIds) ? u.deliveryStoreIds.slice() : [],
        });
      } else {
        userForm.storeId = currentStoreId.value ? String(currentStoreId.value) : '';
      }
      authTab.value = 'data';
      loadUserOptions();
      // 收银员权限清单拉回来后再决定「全选」的初始显示：没单独配过 = 按角色全开，界面显示全勾
      loadCashierPerms().then(() => {
        if (!userForm.cashierFollowRole) return;
        userForm.cashierPerms = allCashierKeys();
      });
      userModal.value = true;
    }
    // 打开「权限复制」弹窗：把来源用户的权限抄给某人
    async function openUserCopy() {
      await loadUserOptions(true);
      userCopySourceId.value = 0;
      userCopyModal.value = true;
    }
    // 执行权限复制：角色、数据权限、价格控制参数一起抄
    function applyUserCopy() {
      const src = userOptionUsers.value.find((u) => Number(u.id) === Number(userCopySourceId.value));
      if (!src) { showToast('请先选择来源用户', 'error'); return; }
      const ids = (a) => (Array.isArray(a) ? a.slice() : []);
      Object.assign(userForm, {
        roleIds: (src.roles || []).map((r) => r.id),
        personTypes: ids(src.personTypes), hidePrices: ids(src.hidePrices), colPublic: !!src.colPublic,
        dataScope: src.dataScope || 2, scopeStoreIds: ids(src.scopeStoreIds),
        salesmanScope: src.salesmanScope || 1, scopeSalesmanIds: ids(src.scopeSalesmanIds),
        scopeSupplierIds: ids(src.scopeSupplierIds), scopeCategoryIds: ids(src.scopeCategoryIds),
        purchasePriceUpLimit: Number(src.purchasePriceUpLimit || 0),
        purchaseLimitOn: Number(src.purchasePriceUpLimit || 0) > 0,
        freshPriceUpLimit: Number(src.freshPriceUpLimit || 0),
        freshLimitOn: Number(src.freshPriceUpLimit || 0) > 0,
        wholesalePriceDownLimit: Number(src.wholesalePriceDownLimit || 0),
        wholesaleLimitOn: Number(src.wholesalePriceDownLimit || 0) > 0,
        cashierFollowRole: !Array.isArray(src.cashierPerms),
        cashierPerms: Array.isArray(src.cashierPerms) ? src.cashierPerms.slice() : allCashierKeys(),
        cashierPermDirty: Array.isArray(src.cashierPerms),
        deliveryAllStores: !Array.isArray(src.deliveryStoreIds) || !src.deliveryStoreIds.length,
        deliveryStoreIds: Array.isArray(src.deliveryStoreIds) ? src.deliveryStoreIds.slice() : [],
      });
      userCopyModal.value = false;
      showToast(`已复制「${src.realName || src.username}」的权限，点保存生效`);
    }
    // 提交用户：名称必填，新建时账号与至少 6 位密码必填
    async function submitUser() {
      if (!userForm.realName.trim()) { showToast('请填写名称', 'error'); return; }
      if (!userEditing.value && !userForm.username.trim()) { showToast('请填写登录账号', 'error'); return; }
      if (!userEditing.value && userForm.password.trim().length < 6) { showToast('初始密码至少 6 位', 'error'); return; }
      if (!userForm.roleIds.length) { showToast('请至少选择一个角色', 'error'); return; }
      if (userForm.userCode && !/^\d{4,10}$/.test(userForm.userCode.trim())) { showToast('用户编码需为 4~10 位数字', 'error'); return; }
      if (userForm.dataScope === 3 && !userForm.scopeStoreIds.length) { showToast('选择「查看指定机构数据」时，请至少选择一个机构', 'error'); return; }
      const body = {
        username: userForm.username, password: userForm.password,
        realName: userForm.realName, phone: userForm.phone, contactPhone: userForm.contactPhone,
        userCode: userForm.userCode, department: userForm.department, duty: userForm.duty, address: userForm.address,
        storeId: userForm.storeId === '' ? null : Number(userForm.storeId),
        roleIds: userForm.roleIds, status: userForm.status,
        personTypes: userForm.personTypes, hidePrices: userForm.hidePrices, colPublic: userForm.colPublic,
        dataScope: userForm.dataScope, scopeStoreIds: userForm.scopeStoreIds,
        salesmanScope: userForm.salesmanScope, scopeSalesmanIds: userForm.scopeSalesmanIds,
        scopeSupplierIds: userForm.scopeSupplierIds, scopeCategoryIds: userForm.scopeCategoryIds,
        purchasePriceUpLimit: userForm.purchaseLimitOn ? Number(userForm.purchasePriceUpLimit || 0) : 0,
        freshPriceUpLimit: userForm.freshLimitOn ? Number(userForm.freshPriceUpLimit || 0) : 0,
        wholesalePriceDownLimit: userForm.wholesaleLimitOn ? Number(userForm.wholesalePriceDownLimit || 0) : 0,
        cashierPerms: cashierPermsForSave(),
        deliveryAllStores: userForm.deliveryAllStores,
        deliveryStoreIds: userForm.deliveryAllStores ? [] : (userForm.deliveryStoreIds || []).slice(),
      };
      try {
        if (userEditing.value) await request('/system/users/' + userEditing.value, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/system/users', { method: 'POST', body: JSON.stringify(body) });
        userModal.value = false;
        showToast(userEditing.value ? '用户已保存' : '用户已创建');
        userOptionsLoaded = false;
        loadUsers(); loadRoles();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开重置密码弹窗并清空输入
    function showPwdModal(u) { pwdTarget.value = u; pwdValue.value = ''; pwdModal.value = true; }
    // 提交重置密码：至少 6 位，成功后该用户旧令牌立即失效
    async function submitPwd() {
      if (!pwdValue.value || pwdValue.value.length < 6) { showToast('密码至少 6 位', 'error'); return; }
      try {
        await request('/system/users/' + pwdTarget.value.id + '/password', {
          method: 'PUT', body: JSON.stringify({ password: pwdValue.value }),
        });
        pwdModal.value = false; showToast('密码已重置，该用户旧登录状态立即失效');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除用户（软删除，删后不能登录）
    async function removeUser(u) {
      if (!await uiConfirm(`确认删除用户「${u.realName || u.username}」？删除后该账号无法登录。`)) return;
      try {
        await request('/system/users/' + u.id, { method: 'DELETE' });
        showToast('用户已删除');
        if (userEditing.value === u.id) userModal.value = false;
        userOptionsLoaded = false;
        loadUsers(); loadRoles();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 在编辑弹窗里删当前用户（先按 id 找到列表行）
    function removeUserById() {
      const u = userRows.value.find((x) => Number(x.id) === Number(userEditing.value));
      if (!u) { showToast('请先保存该用户', 'error'); return; }
      removeUser(u);
    }

    // ---------- 账号安全体检：明文密码扫描与一键加密（1.25.0） ----------
    // 老库里早期账号是明文存的，登录时才会自动转哈希，没人登录的就一直明文躺着。
    // 这里先把它们列出来，再一次批量升级；升级只换存储方式，密码本身不变，用户照常登录、不被踢线。
    const secCheckOpen = ref(false);
    const secCheckBusy = ref(false);
    const secCheckData = ref({ total: 0, plainCount: 0, list: [] });
    // 打开账号安全体检：列出密码还是明文的账号
    async function openSecurityCheck() {
      secCheckOpen.value = true;
      secCheckBusy.value = true;
      try {
        const d = await request('/system/users/security-scan');
        secCheckData.value = { total: d.total || 0, plainCount: d.plainCount || 0, list: d.list || [] };
      } catch (e) {
        showToast(e.message, 'error');
        secCheckOpen.value = false;
      } finally {
        secCheckBusy.value = false;
      }
    }
    // 关闭安全体检弹窗
    function closeSecurityCheck() { secCheckOpen.value = false; }
    // 把明文密码批量升级为加密存储（密码本身不变）
    async function doSecurityUpgrade() {
      const n = Number(secCheckData.value.plainCount || 0);
      if (!n) { showToast('没有需要升级的账号'); return; }
      const ok = await uiConfirm(`把 ${n} 个账号的明文密码升级为加密存储？\n\n只改存储方式，密码本身不变：这些账号照常登录，也不会被踢下线。`);
      if (!ok) return;
      secCheckBusy.value = true;
      try {
        const d = await request('/system/users/security-upgrade', { method: 'POST' });
        const failed = d.failed || [];
        showToast(`已升级 ${d.upgraded || 0} 个账号${failed.length ? '，' + failed.length + ' 个需人工重置' : ''}`, failed.length ? 'error' : 'success');
        await openSecurityCheck();
        if (failed.length) console.warn('账号安全体检：以下账号需要人工重置密码', failed);
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        secCheckBusy.value = false;
      }
    }
    // 取角色列表
    async function loadRoles() {
      try { roleRows.value = await request('/system/roles'); } catch (e) { showToast(e.message, 'error'); }
    }
    // 取权限树（只取一次）
    async function loadPermTree() {
      if (permTree.value.length) return;
      try { permTree.value = await request('/system/perm-tree'); } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开角色权限编辑弹窗，带回已勾权限
    function showRoleModal(role) {
      roleEditing.value = role;
      Object.assign(roleForm, {
        permissionIds: [...(role.permissionIds || [])],
        maxDiscountRate: Number(role.maxDiscountRate),
        maxPriceChangeRate: Number(role.maxPriceChangeRate),
        allowBelowCost: !!role.allowBelowCost,
      });
      roleModal.value = true;
    }
    // 递归收集某节点及其子节点的全部权限 id
    function permAllIds(node) {
      const ids = [node.id];
      (node.children || []).forEach((c) => ids.push(...permAllIds(c)));
      return ids;
    }
    // 该权限节点是否已勾选
    function permChecked(node) {
      return (roleForm.permissionIds || []).includes(node.id);
    }
    // 节点勾选状态：全选 / 部分 / 未选（父节点三态）
    function permGroupState(node) {
      const ids = permAllIds(node);
      const hit = ids.filter((id) => roleForm.permissionIds.includes(id)).length;
      return hit === 0 ? 'none' : (hit === ids.length ? 'all' : 'some');
    }
    // 点父节点：全选或全不选它下面所有权限
    function togglePermNode(node) {
      const ids = permAllIds(node);
      const state = permGroupState(node);
      if (state === 'all') {
        roleForm.permissionIds = roleForm.permissionIds.filter((id) => !ids.includes(id));
      } else {
        roleForm.permissionIds = Array.from(new Set([...roleForm.permissionIds, ...ids]));
      }
    }
    // 单个权限勾选/取消
    function togglePermId(id) {
      const set = new Set(roleForm.permissionIds);
      if (set.has(id)) set.delete(id); else set.add(id);
      roleForm.permissionIds = Array.from(set);
    }
    // 保存角色权限与收银限制
    async function submitRole() {
      try {
        await request('/system/roles/' + roleEditing.value.id, {
          method: 'PUT',
          body: JSON.stringify({
            permissionIds: roleForm.permissionIds,
            maxDiscountRate: Number(roleForm.maxDiscountRate),
            maxPriceChangeRate: Number(roleForm.maxPriceChangeRate),
            allowBelowCost: !!roleForm.allowBelowCost,
          }),
        });
        roleModal.value = false;
        showToast('角色权限已保存，相关用户下一请求即生效');
        loadRoles(); loadPermTree();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 分页取操作日志
    async function loadLogs(p) {
      if (p) logPage.value = p;
      try {
        const q = new URLSearchParams({ page: logPage.value, size: logSize.value });
        if (logModule.value) q.set('module', logModule.value);
        if (logKeyword.value) q.set('keyword', logKeyword.value);
        if (logDateFrom.value) q.set('dateFrom', logDateFrom.value);
        if (logDateTo.value) q.set('dateTo', logDateTo.value);
        const d = await request('/system/logs?' + q);
        logRows.value = d.records; logTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置日志筛选并回到第 1 页
    function resetLogFilter() {
      logModule.value = ''; logKeyword.value = ''; logDateFrom.value = ''; logDateTo.value = '';
      loadLogs(1);
    }
    // 用户所属角色名连成一串
    function roleNamesOf(u) { return (u.roles || []).map((r) => r.name).join(' / ') || '未分配'; }

    // ---------- 日志中心（登录退出 / 收银员 / 进销存 / 报表 / 系统设置 一处看全） ----------
    const lcType = ref('all');
    const lcTypes = ref([]);
    const lcCounts = ref({});
    const lcStores = ref([]);
    const lcStore = ref('');
    const lcFrom = ref('');
    const lcTo = ref('');
    const lcKw = ref('');
    const lcRows = ref([]); const lcTotal = ref(0); const lcPage = ref(1); const lcSize = ref(20);
    const lcToday = ref('');

    /** 时间快捷区间：今天 / 昨天 / 本周 / 上周 / 本月 / 近7天 */
    const lcRanges = [
      { key: 'today', name: '今天', hint: '只看今天的日志' },
      { key: 'yesterday', name: '昨天', hint: '只看昨天的日志' },
      { key: 'week', name: '本周', hint: '本周一到今天' },
      { key: 'lastWeek', name: '上周', hint: '上周一到上周日' },
      { key: 'month', name: '本月', hint: '本月 1 号到今天' },
      { key: 'last7', name: '近7天', hint: '最近 7 天（含今天）' },
    ];
    // Date → YYYY-MM-DD（日志中心日期用）
    function lcFmt(d) {
      const p = (x) => String(x).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    /** 日期基准优先用服务器返回的今天，避免操作员电脑时间不准导致查空 */
    function lcBase() {
      const t = lcToday.value;
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) { const a = t.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); }
      return new Date();
    }
    // 相对基准日偏移 n 天的日期串
    function lcDay(n) { const d = lcBase(); d.setDate(d.getDate() + n); return lcFmt(d); }
    // 取某天所在自然周的周一（周一为一周第一天）
    function lcWeekStart(d) { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
    // 快捷时间范围 key → [起, 止] 两个日期串
    function logRangeOf(key) {
      const today = lcDay(0);
      if (key === 'today') return [today, today];
      if (key === 'yesterday') { const y = lcDay(-1); return [y, y]; }
      if (key === 'week') return [lcFmt(lcWeekStart(lcBase())), today];
      if (key === 'lastWeek') {
        const mon = lcWeekStart(lcBase()); mon.setDate(mon.getDate() - 7);
        const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
        return [lcFmt(mon), lcFmt(sun)];
      }
      if (key === 'month') { const b = lcBase(); return [lcFmt(new Date(b.getFullYear(), b.getMonth(), 1)), today]; }
      if (key === 'last7') return [lcDay(-6), today];
      return ['', ''];
    }
    /** 当前日期正好落在某个区间上就高亮；区间重合时只亮排在前面的（周一那天「本周」与「近7天」同区间） */
    function isLogRangeActive(key) {
      const [f, t] = logRangeOf(key);
      if (!f || lcFrom.value !== f || lcTo.value !== t) return false;
      for (const r of lcRanges) {
        if (r.key === key) return true;
        const [f2, t2] = logRangeOf(r.key);
        if (f2 === f && t2 === t) return false;
      }
      return true;
    }
    // 选快捷时间范围并重查日志中心
    function pickLogRange(key) {
      const [f, t] = logRangeOf(key);
      lcFrom.value = f; lcTo.value = t;
      loadLogCenter(1);
    }

    // 相对今天偏移 n 天的日期串（收银日志默认近 7 天用）
    function dayOffset(n) {
      const d = new Date();
      d.setDate(d.getDate() + n);
      const p = (x) => String(x).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    // 取日志中心的类型清单、门店与今日各类型条数
    async function loadLogCenterMeta() {
      try {
        const d = await request('/system/log-center/meta');
        lcTypes.value = d.types || [];
        lcCounts.value = d.counts || {};
        lcStores.value = d.stores || [];
        lcToday.value = d.today || '';
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 分页取日志中心记录；日期清空时按当天查，不查全量
    async function loadLogCenter(p) {
      if (p) lcPage.value = p;
      // 时间没填就按当天查：清空日期后点查询，不该变成查全量
      if (!lcFrom.value) lcFrom.value = lcDay(0);
      if (!lcTo.value) lcTo.value = lcDay(0);
      try {
        const q = new URLSearchParams({ type: lcType.value, page: lcPage.value, size: lcSize.value });
        if (lcFrom.value) q.set('dateFrom', lcFrom.value);
        if (lcTo.value) q.set('dateTo', lcTo.value);
        if (lcKw.value) q.set('keyword', lcKw.value);
        if (lcStore.value) q.set('storeId', lcStore.value);
        const d = await request('/system/log-center?' + q);
        lcRows.value = d.records || [];
        lcTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 首次进日志中心：取类型清单并默认查当天
    async function initLogCenter() {
      await loadLogCenterMeta();
      if (!lcFrom.value && !lcTo.value) { lcFrom.value = lcDay(0); lcTo.value = lcDay(0); }
      loadLogCenter(1);
    }
    // 切日志类型并重查
    function switchLogType(k) {
      lcType.value = k;
      loadLogCenter(1);
    }
    // 日志中心筛选复位（类型全部、当天）
    function resetLogCenter() {
      lcType.value = 'all'; lcStore.value = ''; lcKw.value = '';
      lcFrom.value = lcDay(0); lcTo.value = lcDay(0);
      loadLogCenter(1); loadLogCenterMeta();
    }
    // 日志类型 key → 中文名
    function lcTypeName(k) {
      const t = lcTypes.value.find((x) => x.key === k);
      return t ? t.name : k;
    }
    /** 导出当前页查询结果（最多 200 条，够核对；全量导出走查询条件缩小范围） */
    function exportLogCenter() {
      if (!lcRows.value.length) { showToast('当前没有可导出的日志', 'error'); return; }
      const head = ['时间', '类型', '操作人', '账号', '门店', '操作内容', '明细', '终端', 'IP', '结果'];
      const lines = [head.join(',')];
      lcRows.value.forEach((r) => {
        const cols = [
          fmtTime(r.time), r.typeName, r.realName, r.username, r.storeName,
          r.action, r.detail, r.terminal, r.ip, r.success ? '成功' : '失败',
        ].map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"');
        lines.push(cols.join(','));
      });
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `日志中心-${lcTypeName(lcType.value)}-${dayOffset(0)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      showToast('已导出 ' + lcRows.value.length + ' 条');
    }
    // 日志附加数据（JSON）拍平成可读文本
    function logDetail(p) {
      if (!p) return '-';
      try {
        const o = typeof p === 'string' ? JSON.parse(p) : p;
        const parts = [];
        if (o.productName) parts.push(o.productName);
        if (o.before != null && o.after != null) parts.push(`${o.before} → ${o.after}`);
        else if (o.amount != null) parts.push(`金额 ${o.amount}`);
        if (o.orderNo) parts.push(o.orderNo);
        if (o.refundNo) parts.push(o.refundNo);
        return parts.join('，') || JSON.stringify(o);
      } catch { return String(p); }
    }

    // ---------- 支付核对（通道已扣款、后台却没记账的收款；P0-3 预登记表 payment_pending） ----------
    const pchkStatus = ref('');
    const pchkRows = ref([]);
    const pchkTotal = ref(0); const pchkPage = ref(1); const pchkSize = ref(20);
    const PCHK_STATUS = [
      { key: '', name: '全部状态' },
      // 2026-12-27（1.34.8）：扫码支付等待超时、通道结果还没回来 —— 收银台会主动上报，
      // 这里排在最前，因为这种单最可能"顾客已扣款、系统没记账"
      { key: '3', name: '等待超时结果未确认' },
      { key: '2', name: '记账失败待核对' },
      { key: '0', name: '预登记未回写' },
      // 2026-12-27（1.35.1）：顾客在手机上取消了支付（通道已关闭这笔单）—— 明确没收到钱，
      // 不用核对补记；留这条状态是为了能统计/追溯「扫了又取消」的单量
      { key: '4', name: '顾客已取消/订单已关闭' },
      { key: '1', name: '已入账' },
    ];
    // 分页取支付待确认/异常核对列表
    async function loadPayPending(p) {
      if (p) pchkPage.value = p;
      try {
        const q = new URLSearchParams({ page: pchkPage.value, size: pchkSize.value });
        if (pchkStatus.value !== '') q.set('status', pchkStatus.value);
        const d = await request('/payments/pending?' + q);
        pchkRows.value = (d && d.records) || [];
        pchkTotal.value = (d && d.total) || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 支付核对首次加载
    function initPayPending() { loadPayPending(1); }
    // 支付核对按状态重查
    function payPendingSearch() { loadPayPending(1); }
    // 重置支付核对筛选
    function resetPayPending() { pchkStatus.value = ''; loadPayPending(1); }
    // 支付核对状态样式：未确认/记账失败最需关注；已取消是终态、不用人跟进，用蓝色徽章
    function payPendingStatusClass(s) {
      const n = Number(s);
      if (n === 4) return 'st-5';
      return (n === 2 || n === 3) ? 'st-3' : (n === 0 ? 'st-1' : 'st-2');
    }
    // 正在核对的记录 id：按钮转圈用，同时防止连点造成重复补记
    const pchkBusyId = ref(0);
    /**
     * 2026-12-27（1.34.8）核对通道并补记账。
     * 收银台扫码等待超时（顾客输密码慢）会先记成「等待超时结果未确认」；
     * 这里查一次通道：成功就补账（订单余额/流水一起更新），仍在支付中就等会儿再点，
     * 通道明确失败就标成「记账失败待核对」，由收银员决定重收还是退款。
     */
    async function reconfirmPayPending(r) {
      if (!r || pchkBusyId.value) return;
      pchkBusyId.value = r.id;
      try {
        const d = await request('/payments/pending/reconfirm', { method: 'POST', body: JSON.stringify({ id: r.id }) });
        const msg = (d && d.message) || '已核对';
        showToast(msg, d && d.status === 'PAID' ? '' : 'error');
        await loadPayPending();
      } catch (e) { showToast(e.message, 'error'); }
      finally { pchkBusyId.value = 0; }
    }

