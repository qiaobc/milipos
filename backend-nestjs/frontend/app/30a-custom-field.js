/* ===== 拆分片段：30a-custom-field.js =====
   本段：自定义字段（1.31）：定义缓存、表单取值、列表列、打印带出、筛选条件、配置页增删改
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 自定义字段（1.31） ====================
    // 客户想记的商品 / 会员信息（货架号、车牌、临期天数…）不再改表改代码：
    // 定义存 sys_custom_field，值存 product.ext_json / member.ext_json。
    // 硬约定：① 编码建好后不能改（历史值按编码对应）；② 停用只隐藏输入框，不删历史值；
    //         ③ 值只在后端过一遍校验（必填 / 类型 / 下拉范围），前端这里只负责收集和显示。
    const CF_ENTITIES = [
      { key: 'product', name: '商品档案' },
      { key: 'member', name: '会员档案' },
    ];
    const CF_TYPES = [
      { key: 'text', name: '文本' },
      { key: 'number', name: '数字' },
      { key: 'date', name: '日期' },
      { key: 'select', name: '下拉选项' },
      { key: 'switch', name: '是 / 否' },
    ];
    // cfDefs 只放启用中的定义（表单、列表用）；cfDefsAll 连停用的一起放（配置页用）
    const cfDefs = reactive({ product: [], member: [] });
    const cfDefsAll = reactive({ product: [], member: [] });
    const cfLoaded = ref(false);
    const cfLoading = ref(false);

    /** 把后端返回的定义列表按主体分到两个缓存里 */
    function cfFillCache(list, withDisabled) {
      const target = withDisabled ? cfDefsAll : cfDefs;
      target.product = (list || []).filter((d) => d.entity === 'product');
      target.member = (list || []).filter((d) => d.entity === 'member');
    }

    /**
     * 拉字段定义：第一次拉就缓存住，除非 force。
     * 有 system:config 的账号走 /custom-field/all 一次拿全（含停用）；
     * 普通账号 403 就退回按主体拉启用的——表单和列表照样能渲染。
     */
    async function loadCustomFieldDefs(force) {
      if (cfLoaded.value && !force) return;
      if (cfLoading.value) return;
      cfLoading.value = true;
      try {
        let all = null;
        try { all = await request('/custom-field/all'); } catch (e) { all = null; }
        if (Array.isArray(all)) {
          cfFillCache(all.filter((d) => d.enabled), false);
          cfFillCache(all, true);
        } else {
          const [p, m] = await Promise.all([
            request('/custom-field/defs?entity=product'),
            request('/custom-field/defs?entity=member'),
          ]);
          cfFillCache([].concat(p || [], m || []), false);
          cfFillCache([].concat(p || [], m || []), true);
        }
        cfLoaded.value = true;
      } catch (e) {
        // 定义读不到不能把商品 / 会员页面一起拖死：当作没有自定义字段
      } finally {
        cfLoading.value = false;
      }
    }

    /** 某主体启用中的定义（表单按这个顺序渲染输入框） */
    function cfEnabled(entity) { return cfDefs[entity] || []; }
    /** 列表要显示的列：启用了 + 勾了「列表显示」 */
    function cfListDefs(entity) { return cfEnabled(entity).filter((d) => d.showInList); }
    /** 定义类型的中文名 */
    function cfTypeName(t) { const x = CF_TYPES.find((c) => c.key === t); return x ? x.name : t; }
    /** 下拉选项：后端给的是数组，保险起见兜一下 */
    function cfOptions(d) { return Array.isArray(d.options) ? d.options : []; }
    /** 默认值文案（是/否字段把 1/0 翻成中文） */
    function cfDefaultText(d) {
      if (d.fieldType === 'switch') return Number(d.defaultValue) === 1 ? '是' : '否';
      return String(d.defaultValue);
    }
    /** 列表 / 详情里值的显示文案：是/否翻中文，空值给「—」 */
    function cfDisplay(d, v) {
      if (d.fieldType === 'switch') {
        if (v === '' || v === null || v === undefined) return '—';
        return Number(v) === 1 || v === true ? '是' : '否';
      }
      return v === '' || v === null || v === undefined ? '—' : String(v);
    }
    /**
     * 打开表单时补默认值：只补「没有值」的 key，已有值一律不覆盖。
     * 不补的话开关类字段第一次打开是 undefined，用户看着像坏了。
     */
    function cfInitValues(entity, target) {
      if (!target || typeof target !== 'object') return {};
      cfEnabled(entity).forEach((d) => {
        const cur = target[d.code];
        const empty = cur === undefined || cur === null || cur === '';
        if (d.fieldType === 'switch') { if (empty) target[d.code] = Number(d.defaultValue) === 1 ? 1 : 0; return; }
        if (empty && d.defaultValue !== '') target[d.code] = d.defaultValue;
      });
      return target;
    }
    /** 提交前整理：只留启用字段的 key，空字符串转 null（后端按 null 当没填） */
    function cfCollect(entity, src) {
      const out = {};
      cfEnabled(entity).forEach((d) => {
        const v = src ? src[d.code] : undefined;
        if (v === '' || v === null || v === undefined) return;
        out[d.code] = v;
      });
      return out;
    }
    /** 打印要带出的字段：启用了且勾了「打印带出」 */
    function cfPrintDefs(entity) { return cfEnabled(entity).filter((d) => d.showInPrint); }
    /**
     * 单据明细可打印列 = 系统固定列 + 商品自定义字段（勾了「打印带出」的）。
     * 自定义列 key 加 cf_ 前缀，避免和系统列（sku/barcode/qty…）撞名；
     * 模板里存的就是这个 key，所以编码改了列会失效——这也是编码不允许改的原因之一。
     */
    function printColDefsAll() {
      const out = PRINT_COLUMNS.slice();
      cfPrintDefs('product').forEach((d) => {
        const key = 'cf_' + d.code;
        if (out.some((c) => c.key === key)) return;
        out.push({ key: key, label: d.name, width: d.fieldType === 'number' ? 66 : 84, cf: true });
      });
      return out;
    }

    /**
     * 列表筛选（1.32）：每个主体一份「字段编码 → 条件值」，只把填了的拼成 ext 参数。
     * 后端是 JSON_UNQUOTE(JSON_EXTRACT(ext_json,'$.code')) LIKE '%值%'，属于「包含」匹配：
     * 文本不用打全，数字 / 日期输一部分也能查出来（这是刻意的，客户记不住整串）。
     */
    const cfFilter = reactive({ product: {}, member: {} });
    /** 该主体能拿来筛选的字段：启用中的都算，不要求勾「列表显示」（筛完可以不显示这列） */
    function cfFilterDefs(entity) { return cfEnabled(entity); }
    /** 拼 ext 查询参数：一个条件都没填返回空串，不要给后端塞个 {} */
    function cfFilterExt(entity) {
      const src = cfFilter[entity] || {};
      const out = {};
      cfEnabled(entity).forEach((d) => {
        const v = src[d.code];
        if (v === '' || v === null || v === undefined) return;
        // 是/否字段存的是 1/0，统一转字符串再交给后端做包含匹配
        out[d.code] = String(v);
      });
      return Object.keys(out).length ? JSON.stringify(out) : '';
    }
    /** 清空该主体的自定义筛选项（页面「重置」调用） */
    function cfFilterClear(entity) {
      const o = cfFilter[entity];
      Object.keys(o).forEach((k) => { delete o[k]; });
    }

    // ---------- 配置页（设置中心 → 自定义字段） ----------
    const cfEntity = ref('product');
    const cfRows = computed(() => cfDefsAll[cfEntity.value] || []);
    const cfEntityName = computed(() => {
      const e = CF_ENTITIES.find((x) => x.key === cfEntity.value);
      return e ? e.name : '';
    });
    const cfFormOpen = ref(false);
    const cfEditing = ref(false);
    const cfSaving = ref(false);
    const cfForm = reactive({
      id: null, entity: 'product', code: '', name: '', fieldType: 'text', optionsText: '',
      required: false, enabled: true, showInList: false, showInPrint: false,
      sortNo: 0, defaultValue: '', remark: '',
    });
    const cfFormEntityName = computed(() => {
      const e = CF_ENTITIES.find((x) => x.key === cfForm.entity);
      return e ? e.name : '';
    });
    // 编辑弹窗里的选项预览：按行 / 逗号 / 顿号拆，去重保序（和后端 parseOptions 同一套口径）
    const cfFormOptionList = computed(() => {
      const out = [];
      String(cfForm.optionsText || '')
        .split(/[\n,，、;；]+/)
        .map((s) => String(s || '').trim())
        .forEach((s) => { if (s && out.indexOf(s) < 0) out.push(s); });
      return out;
    });

    /** 进页面时拉定义（含停用） */
    function loadCustomFields() { loadCustomFieldDefs(true); }
    /** 切主体 */
    function cfSwitchEntity(k) { cfEntity.value = k; }
    /** 新增字段（表单里先带上当前主体） */
    function cfOpenNew() {
      Object.assign(cfForm, {
        id: null, entity: cfEntity.value, code: '', name: '', fieldType: 'text', optionsText: '',
        required: false, enabled: true, showInList: false, showInPrint: false,
        sortNo: (cfRows.value.length + 1) * 10, defaultValue: '', remark: '',
      });
      cfEditing.value = false;
      cfFormOpen.value = true;
    }
    /** 编辑字段（编码只读，选项还原成逗号串） */
    function cfOpenEdit(d) {
      Object.assign(cfForm, {
        id: d.id, entity: d.entity, code: d.code, name: d.name, fieldType: d.fieldType,
        optionsText: cfOptions(d).join(','),
        required: !!d.required, enabled: !!d.enabled, showInList: !!d.showInList,
        showInPrint: !!d.showInPrint, sortNo: Number(d.sortNo || 0),
        defaultValue: d.defaultValue === null || d.defaultValue === undefined ? '' : String(d.defaultValue),
        remark: d.remark || '',
      });
      cfEditing.value = true;
      cfFormOpen.value = true;
    }
    function cfCloseForm() { cfFormOpen.value = false; }

    /** 保存字段定义：本地先挡明显错误，剩下的交给后端（编码唯一、下拉必须有选项等） */
    async function cfSubmit() {
      if (cfSaving.value) return;
      const name = String(cfForm.name || '').trim();
      const code = String(cfForm.code || '').trim().toLowerCase();
      if (!name) { showToast('请填写字段名称', 'error'); return; }
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(code)) { showToast('字段编码要字母开头，只能字母 / 数字 / 下划线，最长 40 位', 'error'); return; }
      if (cfForm.fieldType === 'select' && !cfFormOptionList.value.length) { showToast('下拉字段至少要填一个选项', 'error'); return; }
      if (cfForm.fieldType === 'select' && cfForm.defaultValue && cfFormOptionList.value.indexOf(cfForm.defaultValue) < 0) {
        showToast('默认值必须在选项里', 'error'); return;
      }
      cfSaving.value = true;
      try {
        await request('/custom-field/defs', {
          method: 'POST',
          body: JSON.stringify({
            id: cfForm.id || undefined,
            entity: cfForm.entity,
            code,
            name,
            fieldType: cfForm.fieldType,
            options: cfForm.fieldType === 'select' ? cfFormOptionList.value : [],
            required: !!cfForm.required,
            enabled: !!cfForm.enabled,
            showInList: !!cfForm.showInList,
            showInPrint: !!cfForm.showInPrint,
            sortNo: Number(cfForm.sortNo || 0),
            defaultValue: cfForm.fieldType === 'text' || cfForm.fieldType === 'number' || cfForm.fieldType === 'date'
              ? ''
              : String(cfForm.defaultValue || ''),
            remark: String(cfForm.remark || '').trim(),
          }),
        });
        cfFormOpen.value = false;
        showToast(cfEditing.value ? '字段已修改' : '字段已新增');
        await loadCustomFieldDefs(true);
      } catch (e) { showToast(e.message, 'error'); }
      finally { cfSaving.value = false; }
    }

    /** 列表上的快捷开关（启用 / 列表显示 / 打印带出）：直接把整条定义回存一次 */
    async function cfQuickSave(d, patch) {
      try {
        await request('/custom-field/defs', {
          method: 'POST',
          body: JSON.stringify({
            id: d.id, entity: d.entity, code: d.code, name: d.name, fieldType: d.fieldType,
            options: cfOptions(d),
            required: !!d.required,
            enabled: patch.enabled !== undefined ? !!patch.enabled : !!d.enabled,
            showInList: patch.showInList !== undefined ? !!patch.showInList : !!d.showInList,
            showInPrint: patch.showInPrint !== undefined ? !!patch.showInPrint : !!d.showInPrint,
            sortNo: Number(d.sortNo || 0),
            defaultValue: d.defaultValue || '',
            remark: d.remark || '',
          }),
        });
        showToast('已更新');
        await loadCustomFieldDefs(true);
      } catch (e) { showToast(e.message, 'error'); }
    }

    /** 删字段：软删，已录的值保留（客户误删后重建同编码还能接上） */
    async function cfRemove(d) {
      if (!await uiConfirm('删除字段「' + d.name + '」？已录入的值不会丢，但表单里不再显示。')) return;
      try {
        await request('/custom-field/defs/' + d.id, { method: 'DELETE' });
        showToast('字段已删除');
        await loadCustomFieldDefs(true);
      } catch (e) { showToast(e.message, 'error'); }
    }

