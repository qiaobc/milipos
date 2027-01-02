/* ===== 拆分片段：30f-quick-search.js =====
   本段：全站快捷搜索（F8）—— 菜单 / 页面直达，按关键字一次跳过去
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。
   关键表：无（只吃前端菜单表 MENU_GROUPS 与权限 can()），不新增接口。
   坑一：候选只列「有权限且没被隐藏」的菜单项，否则点进去等于被踢回首页，用户会以为系统坏了。
   坑二：结果顺序必须先「名称开头命中」再「包含命中」，输「入库」时要先出采购入库单，
        而不是先出「其他入库单」这种名字里带入库的次要页面。 */

    const qsOpen = ref(false);
    const qsKw = ref('');
    const qsIndex = ref(0);
    /** 候选索引：整站菜单拍平一次，之后每次只做过滤，不再重扫菜单表 */
    const QS_INDEX = (function () {
      const out = [];
      MENU_GROUPS.forEach(function (g) {
        (g.items || []).forEach(function (it) {
          if (!it || it.hidden) return;
          out.push({ group: g.name, name: it.name, page: it.page, perm: it.perm || '' });
        });
      });
      return out;
    })();
    /** 过滤结果：开头命中排前面，包含命中排后面；空关键字时给常用的前 12 条，避免一片空白 */
    const qsRows = computed(function () {
      const k = String(qsKw.value == null ? '' : qsKw.value).trim().toLowerCase();
      const usable = QS_INDEX.filter(function (r) { return !r.perm || can(r.perm); });
      if (!k) return usable.slice(0, 12);
      const head = [];
      const body = [];
      usable.forEach(function (r) {
        const nm = String(r.name || '').toLowerCase();
        const gp = String(r.group || '').toLowerCase();
        if (nm.indexOf(k) === 0) head.push(r);
        else if (nm.indexOf(k) >= 0 || gp.indexOf(k) >= 0) body.push(r);
      });
      return head.concat(body);
    });
    function openQuickSearch() {
      qsKw.value = '';
      qsIndex.value = 0;
      qsOpen.value = true;
      nextTick(function () {
        const el = document.getElementById('qsInput');
        if (el) el.focus();
      });
    }
    function closeQuickSearch() {
      qsOpen.value = false;
    }
    /** ↑↓ 在结果里挪，到头回绕（列表通常很短，回绕比停住好按） */
    function qsMove(d) {
      const n = qsRows.value.length;
      if (!n) return;
      qsIndex.value = (qsIndex.value + Number(d) + n) % n;
    }
    function qsPick(row) {
      if (!row) return;
      closeQuickSearch();
      go(row.page);
    }
    /** 输入时把高亮拉回第一行，否则改完关键字还停在第 7 行，回车跳到不相关页面 */
    watch(qsKw, function () { qsIndex.value = 0; });
