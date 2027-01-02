/* ===== 拆分片段：28-upgrade.js =====
   本段：系统升级（检查更新、备份、覆盖、执行 SQL、重启、健康检查、回滚）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 系统管理 · 系统升级（发布包 → 校验 → 备份 → 覆盖 → SQL → 重启 → 健康检查 → 回滚） ----------
    const upgInfo = ref(null);
    /** 升级源站点：认得出就显示对应平台的 logo，认不出退回通用仓库图标 */
    const upgRepoKind = computed(() => {
      const h = String((upgInfo.value && upgInfo.value.gitHost) || '').toLowerCase();
      if (h.includes('github')) return 'github';
      if (h.includes('gitlab')) return 'gitlab';
      if (h.includes('gitee')) return 'gitee';
      if (h.includes('cnb')) return 'cnb';
      return 'repo';
    });
    const upgRepoTitle = computed(() => {
      const h = (upgInfo.value && upgInfo.value.gitHost) || '';
      const map = { cnb: 'CNB 代码仓库', github: 'GitHub 仓库', gitlab: 'GitLab 仓库', gitee: 'Gitee 仓库', repo: '代码仓库' };
      return map[upgRepoKind.value] + (h ? ' · ' + h : '');
    });
    const upgBusy = ref(false);
    const upgManifestUrl = ref('');
    const upgChecked = ref(null);
    // 上次检查更新的时间：让「刷新」有可见结果，也能看出卡片是不是旧的
    const upgLastCheck = ref('');
    // 目标版本：默认最新，用户可以从下拉里挑一个（比如只升到 1.16.9，不跟最新）
    const upgTarget = ref('');
    // 选中的那个版本的更新简介：选了中间版本就显示中间版本的说明，不能拿最新版糊弄
    const upgTargetNotes = computed(() => {
      const d = upgChecked.value;
      if (!d) return '';
      const hit = (d.versions || []).find((v) => v.version === upgTarget.value);
      return (hit && hit.notes) || d.notes || '';
    });
    // 更新简介逐行拆开：以「⚠」开头的那几行是口径/行为变更提醒，单独高亮，
    // 客户点升级前一眼看到「这一版口径变了」，不用把整段读完
    const upgNotesLines = computed(() => {
      const txt = String(upgTargetNotes.value || '');
      return txt
        .split(/\r?\n/)
        .map((s) => s.trimEnd())
        .filter((s) => s !== '')
        .map((text) => ({ text, warn: /^[-*]?\s*⚠/.test(text.trim()) }));
    });
    // 升级备份：份数、占用、保留天数
    const upgBak = ref({ dir: '', keepDays: 30, count: 0, sizeBytes: 0, items: [] });
    const upgKeepDays = ref(30);
    const upgBakBusy = ref(false);
    const upgJob = ref(null);
    const upgRows = ref([]);
    const upgRule = ref('');
    const upgTotal = ref(0);
    const upgPage = ref(1);
    const upgSize = ref(20);
    let upgPoll = null;

    const UPG_STATUS = {
      running: { text: '进行中', cls: 'upg-run' },
      restarting: { text: '重启中', cls: 'upg-run' },
      success: { text: '成功', cls: 'upg-ok' },
      failed: { text: '失败', cls: 'upg-bad' },
      rolledback: { text: '已回滚', cls: 'upg-warn' },
    };
    // 升级状态 → 中文
    function upgStatusText(s) { return (UPG_STATUS[s] || {}).text || (s || '—'); }
    // 升级状态 → 徽标样式
    function upgStatusClass(s) { return (UPG_STATUS[s] || {}).cls || ''; }
    // 升级模式 → 中文（演练/回滚/正式升级）
    function upgModeText(m) { return m === 'dryRun' ? '演练' : m === 'rollback' ? '回滚' : '真实升级'; }

    // 取升级中心基础信息（当前版本、仓库版本、磁盘可用）
    async function loadUpgradeInfo() {
      try {
        const d = await request('/upgrade/info');
        upgInfo.value = d;
        if (d && d.manifestUrl && !upgManifestUrl.value) upgManifestUrl.value = d.manifestUrl;
      } catch (e) { showToast(e.message || '读取升级信息失败', 'error'); }
    }
    // 进升级中心：清状态并加载信息、历史、备份
    function initUpgradeCenter() {
      upgChecked.value = null; upgJob.value = null; upgBusy.value = false;
      loadUpgradeInfo(); loadUpgradeHistory(1); loadBackups();
    }
    /** 页面右上角「刷新」：版本信息、更新检查结果、升级历史、备份占用全刷一遍，不再是只重读一次 info 看不出变化 */
    async function refreshUpgrade() {
      if (upgBusy.value) return;
      upgBusy.value = true;
      try {
        await loadUpgradeInfo();
        await loadBackups(true);
        await checkUpgrade(true);
        await loadUpgradeHistory(1);
        showToast('已刷新', 'success');
      } finally { upgBusy.value = false; }
    }
    // 检查更新：读仓库发布包清单；只有严格传 true 才静默
    async function checkUpgrade(silent) {
      // 只认严格的 true 才是「静默」：模板里写成 @click="checkUpgrade" 时 Vue 会把点击事件
      // 当第一个参数传进来，事件对象是真值，之前就被误当成静默，导致点按钮既不转圈也不弹提示
      if (silent !== true) silent = false;
      const upgUrl = upgManifestUrl.value.trim();
      const upgGit = !!(upgInfo.value && upgInfo.value.gitSource);
      if (!upgUrl && !upgGit) {
        if (!silent) showToast('先填升级清单地址，或在服务器 .env 里配 UPGRADE_GIT_REPO 走仓库升级', 'error');
        return;
      }
      if (!silent) upgBusy.value = true;
      try {
        const d = await request('/upgrade/check' + (upgUrl ? ('?manifestUrl=' + encodeURIComponent(upgUrl)) : ''));
        // 重新检查时，如果之前选的版本还在列表里就保留，别把用户挑好的版本悄悄切回最新
        const prevTarget = upgTarget.value;
        upgChecked.value = d;
        const stillThere = !!prevTarget && ((d && d.versions) || []).some((v) => v.version === prevTarget);
        upgTarget.value = stillThere ? prevTarget : (d && d.latest ? d.latest : '');
        const now = new Date();
        upgLastCheck.value = fmtClock(now);
        // 三种结果分开报：能升报绿；「本地版本 = 仓库版本」说明已经是最新，是好事也报绿，
        // 不能再用红色报错样式——之前就是这么弹的，用户以为升级按钮坏了；
        // 只有仓库版本比本地还旧（或清单异常拿不到可升版本）才按失败报红。
        if (!silent) {
          const upgSameVer = !d.upgradable && !!d.latest && d.current === d.latest;
          if (d.upgradable) showToast('发现新版本 ' + d.latest, 'success');
          else if (upgSameVer) showToast('已是最新版本 ' + d.latest, 'success');
          else showToast(d.reason || '没有可用的新版本', 'error');
        }
      } catch (e) {
        // 静默刷新（页面「刷新」按钮触发）失败时也要说清楚，否则用户以为刷新按钮又没反应
        showToast(e.message || '检查失败', 'error');
      }
      finally { if (!silent) upgBusy.value = false; }
    }
    // 取备份列表（含可回滚判断与可清理条数）
    async function loadBackups(silent) {
      try {
        const d = await request('/upgrade/backups');
        upgBak.value = d || upgBak.value;
        const n = Number(d && d.keepDays);
        if (Number.isFinite(n) && n >= 1) upgKeepDays.value = n;
      } catch (e) { if (!silent) showToast(e.message || '读取备份信息失败', 'error'); }
    }
    // 保存备份保留天数（1~3650）并立即清理
    async function saveKeepDays() {
      const n = Number(upgKeepDays.value);
      if (!Number.isFinite(n) || n < 1 || n > 3650) { showToast('保留天数填 1~3650 之间的整数', 'error'); return; }
      await doCleanBackups(n, 'days');
    }
    // 按已设天数立即清理备份
    async function cleanBackupsNow() { await doCleanBackups(Number(upgKeepDays.value) || undefined, 'days'); }
    /** 把所有「回不去」的备份一次清掉（跨版本、改过表结构的），可回滚的那份和最近 5 份不动 */
    async function cleanUnrollbackable() {
      const n = Number(upgBak.value && upgBak.value.cleanableCount) || 0;
      if (!n) { showToast('没有可清理的备份：能回滚的那份不许清，另外最近 5 份永远保留', 'success'); return; }
      // 坑：清备份是不可逆操作，确认框必须真是站内的（原生 confirm 在嵌入式浏览器会被吞掉成「点了没反应」）
      if (!await uiConfirm('将清理 ' + n + ' 份「不能回滚」的备份。\n\n' +
        '· 能回滚的那份备份不会删，也删不掉\n' +
        '· 最近 5 份备份无论多新多旧都保留\n' +
        '· 删除后无法恢复（只删程序文件备份，不影响数据库）\n\n确定清理吗？',
        { title: '清理不可回滚备份', confirmText: '清理', cancelText: '取消' })) return;
      await doCleanBackups(undefined, 'unrollbackable');
    }
    // 执行备份清理：mode=days 按天数，mode=unrollbackable 专清回不去的
    async function doCleanBackups(keepDays, mode) {
      if (upgBakBusy.value) return;
      upgBakBusy.value = true;
      try {
        const body = { mode: mode === 'unrollbackable' ? 'unrollbackable' : 'days' };
        if (keepDays) body.keepDays = keepDays;
        const d = await request('/upgrade/backups/clean', { method: 'POST', body: JSON.stringify(body) });
        await loadBackups(true);
        const keep = Number(d && d.keepDays) || upgKeepDays.value;
        const cnt = Number(d && d.removedCount) || 0;
        const mb = ((Number(d.freedBytes) || 0) / 1024 / 1024).toFixed(1);
        if (body.mode === 'unrollbackable') {
          showToast(cnt
            ? ('已清理 ' + cnt + ' 份不可回滚的备份，释放 ' + mb + ' MB（可回滚的那份和最近 5 份保留）')
            : '没有可清理的备份：能回滚的那份不许清，另外最近 5 份永远保留', 'success');
        } else {
          showToast(cnt
            ? ('已清理 ' + cnt + ' 份过期备份，释放 ' + mb + ' MB（保留 ' + keep + ' 天，最近 5 份不动）')
            : ('没有超过 ' + keep + ' 天的备份，无需清理'), 'success');
        }
      } catch (e) { showToast(e.message || '清理失败', 'error'); }
      finally { upgBakBusy.value = false; }
    }
    // 开始升级或演练：先确认目标版本，再提交任务
    async function startUpgrade(dryRun) {
      if (!upgChecked.value || !upgChecked.value.upgradable) { showToast('先点「检查更新」', 'error'); return; }
      const to = upgTarget.value || upgChecked.value.latest;
      const ok = await uiConfirm(
        dryRun
          ? ('演练：下载并校验 ' + to + ' 的发布包、解压看结构，但不会覆盖任何文件、不执行 SQL、不重启服务。继续？')
          : ('把服务端升级到 ' + to + '：先备份当前 dist/public，再覆盖文件、按序执行 SQL、重启服务并做健康检查，任何一步失败自动回滚。升级期间后台会短暂断开，收银台请暂缓结算。继续？'),
        { title: dryRun ? '升级演练' : '开始升级', confirmText: dryRun ? '开始演练' : '确认升级' });
      if (!ok) return;
      upgBusy.value = true;
      try {
        const upgBody = { dryRun: !!dryRun };
        const upgTo = upgManifestUrl.value.trim();
        if (upgTo) upgBody.manifestUrl = upgTo;
        // 选了非最新版本才带 targetVersion：服务端按当时的 commit 取归档，不会偷换成最新
        if (to && to !== upgChecked.value.latest) upgBody.targetVersion = to;
        const d = await request('/upgrade/apply', { method: 'POST', body: JSON.stringify(upgBody) });
        showToast('升级任务已投递 #' + d.id, 'success');
        upgJob.value = { id: d.id, status: 'running', steps: [] };
        pollUpgrade(d.id);
      } catch (e) { showToast(e.message || '投递失败', 'error'); upgBusy.value = false; }
    }
    // 轮询升级任务进度，服务重启时容忍短暂失败
    function pollUpgrade(id) {
      if (upgPoll) { clearInterval(upgPoll); upgPoll = null; }
      let upgFails = 0, upgTicks = 0, upgToldRestart = false;
      const tick = async () => {
        upgTicks++;
        try {
          const d = await request('/upgrade/status/' + id);
          upgFails = 0;
          upgJob.value = d;
          if (d.status === 'restarting') {
            // 文件已经盖完、服务正在自己重启，这时还没有最终结果，继续等
            if (!upgToldRestart) { upgToldRestart = true; showToast('文件已覆盖，服务正在重启，十几秒后自动出结果', 'success'); }
            return;
          }
          if (d.status !== 'running') {
            clearInterval(upgPoll); upgPoll = null; upgBusy.value = false;
            loadUpgradeInfo(); loadUpgradeHistory(1);
            // 升完这一版，之前那张「可升级到 X」的卡片就过期了，清掉要求重新检查，免得误点第二次
            upgChecked.value = null; upgTarget.value = '';
            showToast(d.status === 'success' ? '升级完成' : (d.message || '升级没有成功'), d.status === 'success' ? 'success' : 'error');
          }
        } catch (e) {
          // 升级成功后服务会重启，重启那几秒轮询必然报错，不能当成失败直接放弃；
          // 最多等 90 秒（60 次 × 1.5 秒），后端起来后 status 会把结果补齐
          upgFails++;
          if (!upgToldRestart && upgFails >= 2) { upgToldRestart = true; showToast('服务正在重启，页面稍后自动恢复', 'success'); }
          if (upgFails >= 60 || upgTicks > 240) {
            clearInterval(upgPoll); upgPoll = null; upgBusy.value = false;
            showToast('服务还在重启，请刷新本页确认升级结果', 'error');
          }
        }
      };
      tick();
      upgPoll = setInterval(tick, 1500);
    }
    // 分页取升级历史
    async function loadUpgradeHistory(p) {
      if (p) upgPage.value = p;
      try {
        const d = await request('/upgrade/history?page=' + upgPage.value + '&size=' + upgSize.value);
        upgRows.value = (d && d.records) || [];
        upgTotal.value = (d && d.total) || 0;
        if (d && d.rollbackRule) upgRule.value = d.rollbackRule;
      } catch (e) { upgRows.value = []; }
    }
    // 回滚最近一次升级：不可回滚的直接拦下并说明原因
    async function rollbackUpgrade(row) {
      // 服务端只允许回滚「最近一次成功升级」且每条只能一次，这里先把不能回滚的直接拦下
      if (!row || !row.canRollback) {
        showToast(row && row.rollbackBlock ? row.rollbackBlock
          : '只有最近一次成功升级可以回滚，这条记录不再提供回滚', 'error');
        return;
      }
      const msg = '把服务端从 ' + (row.to_version || '?') + ' 还原回 ' + (row.from_version || '?')
        + '（#' + row.id + ' 升级前）？只还原程序文件（dist/public），不改动数据库；'
        + '同一次升级只能回滚一次，回滚后要回到新版本得重新升级。';
      const r = await uiConfirm(msg, {
        title: '回滚升级（需输入管理员密码）', confirmText: '确认回滚',
        needPassword: true, sqlRisk: false,
      });
      if (!r || !r.ok) return;
      try {
        upgBusy.value = true;
        const d = await request('/upgrade/rollback/' + row.id, {
          method: 'POST', body: JSON.stringify({ password: r.password, confirmSql: !!r.ackSql }),
        });
        showToast('已回滚，当前版本 ' + (d.version || ''), 'success');
        loadUpgradeInfo(); loadUpgradeHistory();
      } catch (e) { showToast(e.message || '回滚失败', 'error'); }
      finally { upgBusy.value = false; }
    }

