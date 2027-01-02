/* ===== 拆分片段：11g-purchase-receipt-actions.js =====
   本段：入库单开单/详情/审核/打印/反审核/作废/提交，以及订单转入库
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // 新开一张入库单（默认带当前门店、仓库与制单人）
    async function openReceiptModal() {
      docCapture();
      try {
        const sid0 = Number(currentStoreId.value) || null;
        await loadSuppliers(sid0 || undefined);
        if (!suppliers.value.length) await loadSuppliers();
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!storeOptions.value.length) await loadStoreMeta();
        if (!receiptProducts.value.length) {
          const d = await request('/products?size=200');
          receiptProducts.value = d.records || [];
        }
        const sid = Number(currentStoreId.value) || null;
        const ownWhs = (whOptions.value || []).filter((w) => Number(w.storeId) === Number(sid));
        const defWh = ownWhs.find((w) => w.isDefault) || ownWhs[0];
        Object.assign(receiptForm, {
          id: null, receiptNo: '', supplierId: (hqSuppliers.value[0] || suppliers.value[0])?.id ?? null,
          storeId: sid, storeKeyword: sid ? receiptStoreNameOf(sid) : '',
          warehouseId: defWh ? defWh.id : (receiptWarehouses.value[0]?.id ?? ''),
          receiveDate: todayStr(), payDate: '', validityNo: '', buyer: '',
          orderNo: '', remark: '', grossWeight: 0, tareWeight: 0,
          feeShareMode: 0, purchaseFee: 0, roundOff: 0, status: 1,
          auditBy: '', auditAt: '', printCount: 0, operatorName: '', createdAt: '',
          supplierPhone: '', supplierAddress: '', items: [newBlankRow()],
        });
        receiptStoreSuggestOpen.value = false;
        receiptFeeItems.value = [];
        receiptEditing.value = true;
        receiptProductKeyword.value = '';
        rcItemPage.value = 1;
        openDocTab('receipt');
      } catch (e) { showToast(e.message, 'error'); }
    }

    /** 点单据行：打开单据详情（默认只读，可切「修改」） */
    async function openReceiptDetail(row) {
      docCapture();
      try {
        if (!suppliers.value.length) await loadSuppliers();
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!storeOptions.value.length) await loadStoreMeta();
        if (!receiptProducts.value.length) {
          const d = await request('/products?size=200');
          receiptProducts.value = d.records || [];
        }
        const d = await request('/purchase-receipts/' + row.id);
        const items = [];
        for (const i of (d.items || [])) {
          let pkgs = i.packages || [];
          if (!pkgs.length) { try { pkgs = (await request('/products/' + i.productId + '/packages')) || []; } catch (e) { pkgs = []; } }
          if (!receiptProducts.value.some((p) => Number(p.id) === Number(i.productId))) {
            receiptProducts.value.push({
              id: i.productId, name: i.productName, barcode: i.barcode || '', sku: i.sku || '',
              spec: i.spec || '', packages: pkgs, salePrice: i.retailPrice || 0,
              costPrice: i.price || 0, memberPrice: i.memberPrice || 0,
            });
          }
          const f = Number(i.packageFactor) || 1;
          items.push({
            productId: i.productId, productName: i.productName, sku: i.sku, barcode: i.barcode,
            spec: i.spec, unitName: i.unitName, packages: pkgs, packageId: i.packageId || null,
            qty: f > 1 && i.qtyPkg != null ? Number(i.qtyPkg) : Number(i.grossQty ?? i.qty),
            price: f > 1 ? Number((Number(i.price) * f).toFixed(2)) : Number(i.price),
            taxRate: Number(i.taxRate) || 0, retailPrice: Number(i.retailPrice) || 0,
            memberPrice: Number(i.memberPrice) || 0, specialPrice: Number(i.specialPrice) || 0,
            stockQty: Number(i.stockQty) || 0, feeAmount: Number(i.feeAmount) || 0,
            productionDate: i.productionDate || '', expireDate: i.expireDate || '', batchNo: i.batchNo || '',
            // 回填明细时按同一口径判定：生鲜 / 称重 / 计件都保留皮重列与净重显示
            isFresh: Number(i.attrFresh) === 1 || Number(i.isWeigh) === 1 || [2, 3].includes(Number(i.priceType)),
            tareWeight: Number(i.tareWeight) || 0,
          });
        }
        const wh = (whOptions.value || []).find((w) => Number(w.id) === Number(d.warehouseId));
        const sid = Number(d.storeId || (wh && wh.storeId)) || null;
        Object.assign(receiptForm, {
          id: d.id, receiptNo: d.receiptNo || '', supplierId: d.supplierId || null,
          storeId: sid, storeKeyword: receiptStoreNameOf(sid),
          warehouseId: d.warehouseId || '', receiveDate: d.receiveDate || '',
          payDate: d.payDate || '', validityNo: d.validityNo || '', buyer: d.buyer || '',
          orderNo: d.orderNo || '', remark: d.remark || '',
          grossWeight: d.grossWeight || 0, tareWeight: d.tareWeight || 0,
          feeShareMode: Number(d.feeShareMode) || 0, purchaseFee: Number(d.purchaseFee) || 0,
          roundOff: Number(d.roundOff) || 0,
          auditBy: d.auditBy || '', auditAt: d.auditAt || '', printCount: Number(d.printCount) || 0,
          status: Number(d.status) || 1, supplierPhone: d.supplierPhone || '',
          supplierAddress: d.supplierAddress || '', createdAt: d.createdAt || '',
          operatorName: d.operatorName || '', items,
        });
        receiptFeeItems.value = [];
        receiptEditing.value = false;
        receiptProductKeyword.value = '';
        rcItemPage.value = 1;
        openDocTab('receipt');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 把查看态的入库单切成可编辑；已审核的要先反审核
    function editCurrentReceipt() {
      if (Number(receiptForm.status) === 2) { showToast('已审核单据不可修改，请先反审核', 'error'); return; }
      receiptEditing.value = true;
      if (!receiptForm.items.some((x) => !(Number(x.productId) > 0))) receiptForm.items.push(newBlankRow());
    }
    // 复制当前入库单成一张新单（清掉单号、审核信息）
    function copyCurrentReceipt() {
      receiptForm.id = null; receiptForm.receiptNo = ''; receiptForm.status = 1;
      receiptForm.auditBy = ''; receiptForm.auditAt = ''; receiptForm.printCount = 0;
      receiptEditing.value = true;
      rcItemPage.value = 1;
      if (!receiptForm.items.some((x) => !(Number(x.productId) > 0))) receiptForm.items.push(newBlankRow());
      showToast('已复制为新单据，保存后生成新单号');
    }
    // 按列表顺序切上/下一张入库单
    function navigateReceipt(dir) {
      if (!receiptForm.id) { showToast('当前是新单据', 'error'); return; }
      const idx = receiptRows.value.findIndex((r) => Number(r.id) === Number(receiptForm.id));
      const next = idx >= 0 ? receiptRows.value[idx + dir] : null;
      if (!next) { showToast(dir > 0 ? '已经是最后一张' : '已经是第一张', 'error'); return; }
      openReceiptDetail(next);
    }
    // 审核当前入库单：必须先保存，已审核的不重复审核
    async function auditCurrentReceipt() {
      if (!receiptForm.id) { showToast('请先保存单据再审核', 'error'); return; }
      if (Number(receiptForm.status) === 2) { showToast('该单据已审核', 'error'); return; }
      try {
        await request('/purchase-receipts/audit', {
          method: 'POST', body: JSON.stringify({ ids: [receiptForm.id] }),
        });
        receiptForm.status = 2; receiptEditing.value = false;
        showToast('单据已审核'); loadPurchaseReceipts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打印当前入库单（走后端出打印数据）
    async function printCurrentReceipt() {
      if (!receiptForm.id) { showToast('请先保存单据再打印', 'error'); return; }
      try {
        const d = await request('/purchase-receipts/' + receiptForm.id);
        const html = await docPrintHtml('receipt', d);
        openPrintWindow(d.receiptNo, html);
        request('/purchase-receipts/' + receiptForm.id + '/print', { method: 'POST' }).catch(() => {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 统一取单据打印 HTML：有自定义模板走模板，没有则用内置版式 */
    async function docPrintHtml(code, d) {
      // 打印要带出「打印带出」的自定义字段，没拉过定义就先拉一次（失败不阻塞打印）
      if (!cfLoaded.value) { try { await loadCustomFieldDefs(); } catch (e) { /* 忽略 */ } }
      const tpl = await resolvePrintTemplate(code);
      if (tpl) return renderPrintTemplate(tpl, code, buildPrintData(code, d));
      return code === 'return' ? returnPrintHtml(d) : receiptPrintHtml(d);
    }
    /** 反审核：已审核单据退回「未审核」，之后可修改或删除（库存与应付不回滚） */
    async function unauditCurrentReceipt() {
      if (!receiptForm.id) return;
      if (Number(receiptForm.status) !== 2) { showToast('单据未审核，无需反审核', 'error'); return; }
      if (!await uiConfirm('反审核后单据回到「未审核」，可以再修改或删除。库存与应付在单据创建时已记账，反审核不会重复冲减；真要退货请另开采购退货单。确定反审核？')) return;
      try {
        await request('/purchase-receipts/' + receiptForm.id + '/unaudit', { method: 'POST' });
        showToast('已反审核，单据现在可以修改或删除');
        await openReceiptDetail({ id: receiptForm.id });
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除当前入库单：已审核的要先反审核，删除会回滚库存
    async function deleteCurrentReceipt() {
      if (!receiptForm.id) { receiptModal.value = false; return; }
      if (Number(receiptForm.status) === 2) {
        showToast('单据已审核，不能删除；如需删除请先反审核', 'error');
        return;
      }
      if (!await uiConfirm('确定删除入库单「' + receiptForm.receiptNo + '」吗？库存会回滚')) return;
      try {
        await request('/purchase-receipts/' + receiptForm.id, { method: 'DELETE' });
        showToast('入库单已删除，库存已回滚');
        receiptModal.value = false; loadPurchaseReceipts(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); loadPurchaseReceipts(); }
    }

    /**
     * 作废入库单：不删单据，库存与应付写反方向红冲，事后查账能看到进出两条。
     * 只对「未审核」单据开放，已审核要先反审核。
     */
    // 作废入库单：已审核先反审核，作废会回滚库存与应付
    async function voidCurrentReceipt() {
      if (!receiptForm.id) return;
      if (Number(receiptForm.status) === 2) { showToast('已审核单据不能作废，请先反审核', 'error'); return; }
      if (!await uiConfirm('作废入库单「' + (receiptForm.receiptNo || '') + '」？\n库存与应付会写一条红冲流水，单据本身保留，作废后不可再审核。')) return;
      try {
        await request('/purchase-receipts/' + receiptForm.id + '/void', {
          method: 'POST', body: JSON.stringify({ reason: '后台作废' }),
        });
        showToast('入库单已作废，库存与应付已红冲');
        await openReceiptDetail({ id: receiptForm.id });
        loadPurchaseReceipts(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }

    /** 采购订单审核后转入库单：把订单明细带进来，补齐收货重量/日期即可入库 */
    async function openReceiptFromOrder(order) {
      try {
        if (!suppliers.value.length) await loadSuppliers();
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!receiptProducts.value.length) {
          const d = await request('/products?size=200');
          receiptProducts.value = d.records || [];
        }
        const d = await request('/purchase-orders/' + order.id);
        // 订单里的商品可能不在默认 200 条里，补进下拉数据源，避免商品列显示空白
        for (const i of (d.items || [])) {
          if (!receiptProducts.value.some((p) => Number(p.id) === Number(i.productId))) {
            receiptProducts.value.push({
              id: i.productId, name: i.productName, barcode: i.barcode || '', sku: i.sku || '',
              spec: i.spec || '', packages: i.packages || [], salePrice: 0, costPrice: 0,
            });
          }
        }
        const items = [];
        for (const i of (d.items || [])) {
          const remain = Number(i.remainQty);
          if (!(remain > 0)) continue;
          const onOrder = i.packageId ? (i.packages || []).find((p) => p.id === i.packageId) : null;
          const base = (i.packages || []).find((p) => p.isBase);
          const usePkg = onOrder || base || null;
          const f = usePkg ? Number(usePkg.factor) || 1 : 1;
          items.push({
            productId: i.productId,
            packages: i.packages || [],
            packageId: usePkg ? usePkg.id : null,
            qty: f > 1 ? Math.max(1, Number((remain / f).toFixed(3))) : remain,
            price: Number((Number(i.price) * f).toFixed(2)),
            productionDate: '', expireDate: '', batchNo: '',
          });
        }
        if (!items.length) { showToast('该采购单已全部入库', 'error'); return; }
        items.push(newBlankRow());   // 末尾留一行空行，方便继续扫码补录其他商品
        const sid = Number(currentStoreId.value) || null;
        const ownWhs = (whOptions.value || []).filter((w) => Number(w.storeId) === Number(sid));
        const defWh = ownWhs.find((w) => w.isDefault) || ownWhs[0];
        Object.assign(receiptForm, {
          supplierId: d.supplierId, storeId: sid, storeKeyword: sid ? receiptStoreNameOf(sid) : '',
          warehouseId: defWh ? defWh.id : (receiptWarehouses.value[0]?.id ?? ''),
          receiveDate: todayStr(), orderNo: d.orderNo, remark: '由采购订单转入',
          grossWeight: 0, tareWeight: 0, items,
        });
        receiptStoreSuggestOpen.value = false;
        receiptProductKeyword.value = '';
        rcItemPage.value = 1;
        receiptModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 保存入库单（可带自动审核）：空行自动清理，只存有数据的行
    async function submitReceipt(autoAudit) {
      if (!receiptEditing.value) { showToast('单据为查看状态，点「修改」后再保存', 'error'); return; }
      const rows = filledRows(receiptForm.items);   // 空行自动清理，只保存有数据的行
      if (!rows.length) { showToast('请至少添加一条入库明细', 'error'); return; }
      const bad = rows.find((i) => !(Number(i.qty) > 0));
      if (bad) { showToast('入库数量必须大于 0', 'error'); return; }
      // 效期商品必须录生产日期（到期日由生产日期 + 保质期自动算），避免入库后查不到效期
      const noProd = rows.find((i) => receiptNeedExpiry(i) && !i.productionDate);
      if (noProd) {
        showToast('「' + (noProd.productName || '商品') + '」要做效期管理，请录入生产日期（到期日会按保质期自动算）', 'error');
        return;
      }
      const badExpire = rows.find((i) => i.productionDate && i.expireDate && i.expireDate < i.productionDate);
      if (badExpire) {
        showToast('「' + (badExpire.productName || '商品') + '」的有效期至不能早于生产日期', 'error');
        return;
      }
      if (Number(receiptForm.tareWeight || 0) > Number(receiptForm.grossWeight || 0)) {
        showToast('皮重不能大于毛重', 'error'); return;
      }
      if (Number(receiptForm.roundOff || 0) < 0) {
        showToast('抹零金额不能为负数', 'error'); return;
      }
      if (Number(receiptForm.roundOff || 0) > receiptTotalWithFee.value) {
        showToast('抹零金额不能大于应付合计', 'error'); return;
      }
      try {
        const d = await request('/purchase-receipts', {
          method: 'POST', body: JSON.stringify({
            storeId: Number(receiptForm.storeId) || null,
            supplierId: receiptForm.supplierId || null,
            warehouseId: receiptForm.warehouseId || null,
            receiveDate: receiptForm.receiveDate || todayStr(),
            payDate: receiptForm.payDate || undefined,
            validityNo: receiptForm.validityNo || undefined,
            buyer: receiptForm.buyer || undefined,
            orderNo: receiptForm.orderNo || '',
            remark: receiptForm.remark,
            grossWeight: Number(receiptForm.grossWeight || 0),
            tareWeight: Number(receiptForm.tareWeight || 0),
            feeShareMode: Number(receiptForm.feeShareMode) || 0,
            purchaseFee: Number(receiptForm.purchaseFee) || 0,
            roundOff: Number(receiptForm.roundOff) || 0,
            autoAudit: !!autoAudit,
            items: rows.map((i) => ({
              productId: Number(i.productId),
              packageId: receiptFactor(i) > 1 ? i.packageId : null,
              qty: Number(i.qty), price: Number(i.price),
              taxRate: Number(i.taxRate) || 0,
              retailPrice: Number(i.retailPrice) || 0,
              memberPrice: Number(i.memberPrice) || 0,
              specialPrice: Number(i.specialPrice) || 0,
              tareWeight: i.isFresh ? Number(i.tareWeight) || 0 : 0,
              productionDate: i.productionDate || undefined,
              expireDate: i.expireDate || undefined,
              batchNo: i.batchNo || undefined,
            })),
          }),
        });
        receiptModal.value = false;
        // 1.33.4：不勾「同时审核」时单据只是存下来了，库存与应付要等审核那一刻才记，
        // 这里必须把口径说清楚，否则采购员会以为货已经进账了。
        showToast(autoAudit
          ? '入库单已生成：' + d.receiptNo + '，已审核并入账（库存、应付已更新）'
          : '入库单已生成：' + d.receiptNo + '，待审核；审核后才计入库存与应付');
        loadPurchaseReceipts();
        if (typeof loadPurchaseOrders === 'function') loadPurchaseOrders();
        loadInventory(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 打开入库单详情（只读查看）
    async function showReceiptDetail(row) {
      docCapture();
      try {
        const d = await request('/purchase-receipts/' + row.id);
        receiptView.value = d; openDocTab('receiptView');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除入库单：二次确认，删除会回滚库存
    async function removeReceipt(row) {
      if (!await uiConfirm('确定删除入库单「' + row.receiptNo + '」吗？库存会回滚')) return;
      try {
        await request('/purchase-receipts/' + row.id, { method: 'DELETE' });
        showToast('入库单已删除，库存已回滚');
        loadPurchaseReceipts(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }

