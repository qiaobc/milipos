/* ===== 拆分片段：09c-member-photo.js =====
   本段：会员照片本地裁成 300×300 后上传、第三方会员名（一个会员挂多家平台）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 会员照片：本地裁成 300×300 方图后上传，只回传相对路径 ----------
    function pickMemberAvatar(input) {
      const file = input && input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = async () => {
          const SIZE = 300;
          const cv = document.createElement('canvas');
          cv.width = SIZE; cv.height = SIZE;
          const ctx = cv.getContext('2d');
          const side = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
          try {
            const r = await request('/upload/member-avatar', {
              method: 'POST', body: JSON.stringify({ dataUrl: cv.toDataURL('image/jpeg', 0.86) }),
            });
            memberForm.avatar = r.url;
            showToast('照片已上传');
          } catch (e) { showToast(e.message, 'error'); }
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
      input.value = '';
    }

    // ---------- 第三方会员名：一个会员可挂多家平台 ----------
    function addMemberExternal() {
      const used = (memberForm.externals || []).map((x) => x.channelCode);
      const free = MEMBER_EXTERNAL_CHANNELS.find((c) => !used.includes(c.code));
      if (!free) { showToast('所有渠道都已添加', 'error'); return; }
      memberForm.externals.push({ channelCode: free.code, channelName: free.name, externalName: '', externalNo: '', remark: '' });
    }
    // 删掉一条第三方会员绑定
    function removeMemberExternal(i) { memberForm.externals.splice(i, 1); }
    // 第三方通道 code → 名称
    function memberExternalName(code) {
      const c = MEMBER_EXTERNAL_CHANNELS.find((x) => x.code === code);
      return c ? c.name : code;
    }
    // 算出还缺哪些必填字段，缺的收在折叠区里要自动展开
    function memberFormMissing() {
      const miss = [];
      // 会员类别是必填项：后端强制，这里也一并校验，避免提交后再报错
      const keys = Array.from(new Set([...memberRequired.value, ...MEMBER_LOCKED_REQUIRED]));
      keys.forEach((k) => {
        const v = memberForm[k];
        if (v === undefined || v === null || v === '' || Number(v) === 0) {
          // 卡号留空且开了自动生成，交给后端生成
          if (k === 'cardNo' && memberCardNoAuto.value) return;
          miss.push(memberFieldLabel(k));
        }
      });
      return miss;
    }
    // 提交会员：先补必填校验，失败就展开折叠区让人看见输入框
    async function submitMember() {
      const miss = memberFormMissing();
      if (miss.length) {
        // 缺的是折叠区字段，就自动展开，不让人对着「请填写」却找不到输入框
        const moreLabels = MEMBER_REQUIRED_FIELDS
          .filter((f) => MEMBER_QUICK_KEYS.indexOf(f.key) < 0).map((f) => f.label);
        if (miss.some((l) => moreLabels.indexOf(l) >= 0)) memberMoreOpen.value = true;
        showToast('请填写' + miss.join('、'), 'error'); return;
      }
      const payload = {
        ...memberForm,
        memberCategoryId: Number(memberForm.memberCategoryId) || null,
        // 自定义字段：只提交启用字段的值（停用字段后端保留原值）
        ext: cfCollect('member', memberForm.ext),
        // 只提交真正填了内容的渠道，空行不落库
        externals: (memberForm.externals || []).filter(
          (x) => String(x.externalName || '').trim() || String(x.externalNo || '').trim(),
        ),
      };
      try {
        if (memberEditing.value) {
          await request('/members/' + memberForm.id, { method: 'PUT', body: JSON.stringify(payload) });
          showToast('会员档案已保存');
        } else {
          await request('/members', { method: 'POST', body: JSON.stringify(payload) });
          showToast('会员创建成功');
        }
        memberModal.value = false; loadMembers(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /**
     * 删除会员（软删除）：档案不再出现在会员列表与收银台识别里。
     * 有储值余额时后端会拒绝，提示先退款清零。
     */
    // 删除会员：有储值余额不让删，历史账（积分/消费/券）仍保留
    async function removeMember(m) {
      const who = m.name || m.phone || m.memberNo || ('ID ' + m.id);
      const ok = await uiConfirm(
        `确定删除会员「${who}」吗？删除后会员档案不再显示，也不能再在收银台识别；积分、消费记录、券等历史账仍保留可查。有储值余额的会员不能删除，需先退款清零。`,
        { title: '删除会员', confirmText: '删除', cancelText: '取消' },
      );
      if (!ok) return;
      try {
        await request('/members/' + m.id, { method: 'DELETE' });
        showToast('会员已删除');
        loadMembers(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 重置会员手机端登录密码：不传密码=123456；传了=自定义（6 位纯数字，柜台小键盘能直接敲） */
    async function resetMemberPwd(custom) {
      if (!memberEditing.value || !memberForm.id) { showToast('请先保存建档，再重置密码', 'error'); return; }
      const pwd = custom ? String(memberForm.newPassword || '').trim() : '';
      if (custom) {
        if (!/^\d{6}$/.test(pwd)) { showToast('密码为 6 位数字', 'error'); return; }
        if (pwd === '123456') { showToast('这就是初始密码，直接点「重置为 123456」即可', 'error'); return; }
        if (/^(\d)\1{5}$/.test(pwd)) { showToast('密码不能是 6 位相同数字', 'error'); return; }
      }
      const ok = await uiConfirm(
        custom
          ? `把「${memberForm.name}」的手机端登录密码改成新密码？`
          : `把「${memberForm.name}」的手机端登录密码重置为 123456？`,
        { title: '重置登录密码', confirmText: '确定' },
      );
      if (!ok) return;
      try {
        const d = await request('/members/' + memberForm.id + '/reset-password', {
          method: 'POST', body: JSON.stringify(custom ? { password: pwd } : {}),
        });
        memberForm.newPassword = '';
        showToast('密码已重置为 ' + d.password + '，会员下次登录必须自己改');
      } catch (e) { showToast(e.message, 'error'); }
    }

    /** 顾客端入口二维码：链接按当前访问域名拼，换域名/上线 HTTPS 都不用改代码 */
    function openMemberQr() {
      memberQrTarget.value = location.protocol + '//' + location.host + '/c/';
      memberQrUrl.value = '/api/customer/entry-qr.png?size=640&_=' + Date.now();
      memberQrModal.value = true;
    }
    // 打印会员二维码（H5 会员端入口），被拦截时提示改用下载图片
    // 新开窗口是独立文档，拿不到站点变量，里面的字号与灰色按「白纸固定墨色」写死
    function printMemberQr() {
      const w = window.open('', '_blank', 'width=520,height=680');
      if (!w) { showToast('浏览器拦截了弹窗，请点「下载图片」后打印', 'error'); return; }
      w.document.write('<html><head><title>会员端二维码</title></head><body style="text-align:center;font-family:sans-serif">'
        + '<h3 style="margin:18px 0 6px">扫码进入会员中心</h3>'
        + '<div style="font-size:12px;color:#666">会员号 / 手机号 + 密码登录</div>'
        + '<img src="' + memberQrUrl.value + '" style="width:320px;height:320px;margin:12px 0">'
        + '<div style="font-size:12px;color:#666">' + memberQrTarget.value + '</div>'
        + '</body></html>');
      w.document.close();
      setTimeout(() => { w.focus(); w.print(); }, 600);
    }

    /**
     * 会员资料打印（1.32）：办完卡给顾客/门店留一张纸质资料。
     * 自定义字段只带勾了「打印带出」的（cfPrintDefs('member')），一个都没勾就只打基础资料，老版式不变；
     * 二维码是全店共用的顾客端入口（顾客扫完用手机号 + 密码登录），不是一人一码。
     * 传参可以是列表行（m）也可以是编辑弹窗里的 memberForm，两者字段名一致。
     */
    function printMemberProfile(row) {
      const m = row && (row.id || row.memberNo) ? row : memberForm;
      if (!m || !(m.id || m.memberNo)) { showToast('请先保存建档，再打印资料', 'error'); return; }
      const extRows = cfPrintDefs('member').map((d) => {
        const v = m.ext ? m.ext[d.code] : '';
        return `<tr><th style="width:110px">${printEsc(d.name)}</th><td>${printEsc(cfDisplay(d, v))}</td></tr>`;
      }).join('');
      const qr = '/api/customer/entry-qr.png?size=320&_=' + Date.now();
      const html = `<h1>会 员 资 料</h1>
        <div class="sub">${printEsc(m.storeName || '总部')}　入会日期：${printEsc(m.joinDate || fmtDate(m.createdAt))}</div>
        <div class="meta">
          <div>会员号：${printEsc(m.memberNo || '-')}</div>
          <div>卡号：${printEsc(m.cardNo || '-')}</div>
          <div>姓名：${printEsc(m.name || '-')}</div>
          <div>手机号：${printEsc(m.phone || '-')}</div>
          <div>会员类别：${printEsc(memberCategoryName(m.memberCategoryId) || '-')}</div>
          <div>状态：${Number(m.status) === 1 ? '正常' : '停用'}</div>
          <div>余额：¥${money(m.balance)}</div>
          <div>积分：${Number(m.points || 0)}</div>
          <div>累计消费：¥${money(m.totalConsumption)}（${Number(m.consumptionCount || 0)} 次）</div>
          <div>开卡来源：${printEsc(m.registerSource || '-')}</div>
          <div>打印时间：${printEsc(fmtTime(new Date()))}</div>
          <div>打印人：${printEsc(userInfo.realName || userInfo.username || '-')}</div>
        </div>
        ${extRows ? `<table><thead><tr><th style="width:110px">资料项</th><th>内容</th></tr></thead><tbody>${extRows}</tbody></table>` : ''}
        <div class="sum"><img src="${qr}" alt="" style="width:96px;height:96px">扫码进入会员中心，用手机号 + 密码登录</div>`;
      openPrintWindow('会员资料 · ' + (m.name || m.memberNo || ''), html);
    }

    // 加载会员字段设置（卡号自动生成、默认类别、必填项）
    async function loadMemberSettings() {      try {
        const d = await request('/members/field-settings');
        memberSetting.cardNoAuto = d.cardNoAuto ? 1 : 0;
        memberSetting.defaultCategoryId = Number(d.defaultCategoryId || 0);
        // 会员类别为必填项：不管老配置里有没有，一律补上，设置页显示为锁定勾选
        const list = Array.isArray(d.requiredFields) ? [...d.requiredFields] : [];
        MEMBER_LOCKED_REQUIRED.forEach((k) => { if (!list.includes(k)) list.push(k); });
        memberSetting.requiredFields = list;
        memberRequired.value = list;
        memberCardNoAuto.value = !!d.cardNoAuto;
        loadMemberCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 保存会员字段设置：必填项总带上几个固定锁死的字段
    async function saveMemberSettings() {
      try {
        const req = Array.from(new Set([...memberSetting.requiredFields, ...MEMBER_LOCKED_REQUIRED]));
        const d = await request('/members/field-settings', {
          method: 'PUT',
          body: JSON.stringify({
            requiredFields: req,
            cardNoAuto: Number(memberSetting.cardNoAuto) === 1,
            defaultCategoryId: Number(memberSetting.defaultCategoryId) || 0,
          }),
        });
        memberSetting.requiredFields = [...d.requiredFields];
        memberRequired.value = d.requiredFields;
        memberCardNoAuto.value = !!d.cardNoAuto;
        showToast('会员设置已保存');
      } catch (e) { showToast(e.message, 'error'); }
    }

