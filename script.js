/**
 * INVOICE STUDIO — CLIENT-SIDE APPLICATION ENGINE
 * Architecture:
 *  1. StorageEngine (IndexedDB for invoices & logos + LocalStorage for preferences)
 *  2. CalculationEngine (Decimal-safe currency & tax arithmetic)
 *  3. ColorEngine (Canvas PNG dominant color extraction + WCAG contrast adaptation)
 *  4. DocumentRenderer (Multi-page A4 layout engine for Classic, Modern & Minimal templates)
 *  5. ExportEngine (Dedicated offscreen A4 PDF & JPG exporter)
 *  6. AppController (Centralized state, safe DOM binding, debounced autosave)
 */

(() => {
  'use strict';

  /* ==========================================================================
     1. CONSTANTS & CURRENCY CONFIGURATION
     ========================================================================== */
  const CURRENCY_CONFIG = {
    INR: { locale: 'en-IN', decimals: 2, symbol: '₹' },
    USD: { locale: 'en-US', decimals: 2, symbol: '$' },
    EUR: { locale: 'de-DE', decimals: 2, symbol: '€' },
    GBP: { locale: 'en-GB', decimals: 2, symbol: '£' },
    AED: { locale: 'en-AE', decimals: 2, symbol: 'AED' },
    CAD: { locale: 'en-CA', decimals: 2, symbol: 'CA$' },
    AUD: { locale: 'en-AU', decimals: 2, symbol: 'A$' },
    SGD: { locale: 'en-SG', decimals: 2, symbol: 'S$' },
    JPY: { locale: 'ja-JP', decimals: 0, symbol: '¥' },
    BDT: { locale: 'bn-BD', decimals: 2, symbol: '৳' },
    NPR: { locale: 'ne-NP', decimals: 2, symbol: 'NPR' }
  };

  const DEFAULT_ACCENT = '#2563EB';
  const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 MB

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function generateUUID() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'inv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
  }

  function createEmptyItem() {
    return {
      id: generateUUID(),
      name: '',
      description: '',
      quantity: 1,
      unit: '',
      unitPrice: 0,
      discount: { type: 'percentage', value: 0 },
      tax: { enabled: false, rate: 0, label: '', category: 'GST' }
    };
  }

  function createDefaultInvoice(invoiceNumber = 'INV-2026-001', template = 'classic') {
    const nowIso = new Date().toISOString();
    return {
      id: generateUUID(),
      company: {
        name: '',
        logo: null,
        address: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
        phone: '',
        email: '',
        website: '',
        taxNumber: '',
        registrationNumber: '',
        extra: ''
      },
      client: {
        name: '',
        company: '',
        address: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
        phone: '',
        email: '',
        taxNumber: '',
        extra: ''
      },
      invoice: {
        number: invoiceNumber,
        type: 'INVOICE',
        issueDate: getTodayISO(),
        dueDate: '',
        purchaseOrder: '',
        reference: '',
        deliveryDate: '',
        currency: 'INR'
      },
      items: [createEmptyItem()],
      taxSettings: {
        mode: 'exclusive',
        roundingStrategy: 'currency-precision',
        taxSummaryEnabled: true
      },
      discount: {
        enabled: false,
        type: 'percentage',
        value: 0
      },
      charges: {
        shipping: { enabled: false, amount: 0, taxEnabled: false, taxRate: 0 },
        other: { enabled: false, label: '', amount: 0, taxEnabled: false, taxRate: 0 }
      },
      payment: {
        bankName: '',
        accountHolder: '',
        accountNumber: '',
        ifsc: '',
        swift: '',
        upi: '',
        method: '',
        instructions: ''
      },
      notes: '',
      terms: '',
      footerText: '',
      design: {
        template: template,
        accentColor: DEFAULT_ACCENT,
        extractedColor: null,
        autoColor: true
      },
      createdAt: nowIso,
      updatedAt: nowIso
    };
  }

  /* ==========================================================================
     2. STORAGE ENGINE (IndexedDB + LocalStorage)
     ========================================================================== */
  const StorageEngine = {
    DB_NAME: 'InvoiceStudioDB',
    DB_VERSION: 1,
    STORE_INVOICES: 'invoices',
    PREFS_KEY: 'invoice_studio_prefs_v1',
    db: null,

    async init() {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
          reject(new Error('IndexedDB is not supported in this browser.'));
          return;
        }
        const req = indexedDB.open(this.DB_NAME, this.DB_VERSION);
        req.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(this.STORE_INVOICES)) {
            const store = db.createObjectStore(this.STORE_INVOICES, { keyPath: 'id' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        req.onsuccess = (event) => {
          this.db = event.target.result;
          resolve(this.db);
        };
        req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
      });
    },

    async saveInvoice(invoiceData) {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readwrite');
        const store = tx.objectStore(this.STORE_INVOICES);
        const clone = JSON.parse(JSON.stringify(invoiceData));
        clone.updatedAt = new Date().toISOString();
        const req = store.put(clone);
        req.onsuccess = () => resolve(clone);
        req.onerror = () => reject(req.error || new Error('Failed to save invoice to IndexedDB.'));
      });
    },

    async getAllInvoices() {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readonly');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = req.result || [];
          list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          resolve(list);
        };
        req.onerror = () => reject(req.error || new Error('Failed to read invoices.'));
      });
    },

    async getInvoiceById(id) {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readonly');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },

    async deleteInvoice(id) {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readwrite');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    },

    getPrefs() {
      try {
        const raw = localStorage.getItem(this.PREFS_KEY);
        return raw ? JSON.parse(raw) : { defaultTemplate: 'classic', lastInvoiceId: null, zoom: 1 };
      } catch (_) {
        return { defaultTemplate: 'classic', lastInvoiceId: null, zoom: 1 };
      }
    },

    savePrefs(partial) {
      try {
        const current = this.getPrefs();
        localStorage.setItem(this.PREFS_KEY, JSON.stringify({ ...current, ...partial }));
      } catch (_) {
        // Ignore LocalStorage quota issues in restricted contexts
      }
    }
  };

  /* ==========================================================================
     3. FINANCIAL CALCULATION ENGINE (Decimal Precision & Tax Allocation)
     ========================================================================== */
  const CalculationEngine = {
    getDecimals(currency) {
      return CURRENCY_CONFIG[currency]?.decimals ?? 2;
    },

    round(val, decimals = 2) {
      if (!Number.isFinite(val)) return 0;
      const factor = Math.pow(10, decimals);
      return Math.round((val + Number.EPSILON) * factor) / factor;
    },

    safeNum(val, min = 0) {
      const n = parseFloat(val);
      if (!Number.isFinite(n) || n < min) return min;
      return n;
    },

    formatCurrency(amount, currency = 'INR') {
      const cfg = CURRENCY_CONFIG[currency] || CURRENCY_CONFIG.INR;
      const safeVal = Number.isFinite(amount) ? amount : 0;
      try {
        return new Intl.NumberFormat(cfg.locale, {
          style: 'currency',
          currency: currency,
          minimumFractionDigits: cfg.decimals,
          maximumFractionDigits: cfg.decimals
        }).format(safeVal);
      } catch (_) {
        return `${cfg.symbol} ${safeVal.toFixed(cfg.decimals)}`;
      }
    },

    calculate(invoiceData) {
      const currency = invoiceData.invoice?.currency || 'INR';
      const decimals = this.getDecimals(currency);
      const isInclusive = invoiceData.taxSettings?.mode === 'inclusive';

      let grossSubtotal = 0;
      let totalItemDiscounts = 0;
      let postItemDiscountSubtotal = 0;

      // Pass 1: Line item base & item-level discounts
      const computedItems = (invoiceData.items || []).map((item) => {
        const qty = this.safeNum(item.quantity, 0);
        const price = this.safeNum(item.unitPrice, 0);
        const lineGross = qty * price;

        let itemDiscountAmt = 0;
        const discType = item.discount?.type || 'percentage';
        const discVal = this.safeNum(item.discount?.value, 0);

        if (discVal > 0 && lineGross > 0) {
          if (discType === 'percentage') {
            const clampedPct = Math.min(100, discVal);
            itemDiscountAmt = lineGross * (clampedPct / 100);
          } else {
            itemDiscountAmt = Math.min(lineGross, discVal);
          }
        }

        const afterItemDiscount = Math.max(0, lineGross - itemDiscountAmt);
        grossSubtotal += lineGross;
        totalItemDiscounts += itemDiscountAmt;
        postItemDiscountSubtotal += afterItemDiscount;

        return {
          raw: item,
          qty,
          price,
          lineGross,
          itemDiscountAmt,
          afterItemDiscount,
          allocatedInvDiscount: 0,
          taxableBase: 0,
          taxAmount: 0,
          lineTotal: 0
        };
      });

      // Pass 2: Invoice-level discount (allocated proportionally across discounted items)
      let invoiceDiscountTotal = 0;
      if (invoiceData.discount?.enabled && postItemDiscountSubtotal > 0) {
        const invDiscType = invoiceData.discount.type || 'percentage';
        const invDiscVal = this.safeNum(invoiceData.discount.value, 0);
        if (invDiscType === 'percentage') {
          invoiceDiscountTotal = postItemDiscountSubtotal * (Math.min(100, invDiscVal) / 100);
        } else {
          invoiceDiscountTotal = Math.min(postItemDiscountSubtotal, invDiscVal);
        }
      }

      // Pass 3: Tax calculation per line item (Exclusive vs Inclusive)
      let taxableAmountTotal = 0;
      let taxTotal = 0;
      const taxBreakdownMap = new Map();

      computedItems.forEach((ci) => {
        const share = postItemDiscountSubtotal > 0 ? ci.afterItemDiscount / postItemDiscountSubtotal : 0;
        ci.allocatedInvDiscount = invoiceDiscountTotal * share;
        const netAfterAllDiscounts = Math.max(0, ci.afterItemDiscount - ci.allocatedInvDiscount);

        const taxEnabled = Boolean(ci.raw.tax?.enabled);
        const taxRate = taxEnabled ? Math.min(100, this.safeNum(ci.raw.tax?.rate, 0)) : 0;

        if (taxEnabled && taxRate > 0) {
          if (isInclusive) {
            // Extract tax from tax-inclusive amount without double-adding
            const base = netAfterAllDiscounts / (1 + taxRate / 100);
            ci.taxableBase = base;
            ci.taxAmount = netAfterAllDiscounts - base;
            ci.lineTotal = netAfterAllDiscounts;
          } else {
            // Tax-exclusive: calculate tax on discounted taxable base
            ci.taxableBase = netAfterAllDiscounts;
            ci.taxAmount = netAfterAllDiscounts * (taxRate / 100);
            ci.lineTotal = netAfterAllDiscounts + ci.taxAmount;
          }

          const category = (ci.raw.tax?.category || 'Tax').trim();
          const customLabel = (ci.raw.tax?.label || '').trim();
          const key = `${category}|${customLabel}|${taxRate}`;
          const prev = taxBreakdownMap.get(key) || {
            category,
            label: customLabel,
            rate: taxRate,
            taxable: 0,
            tax: 0
          };
          prev.taxable += ci.taxableBase;
          prev.tax += ci.taxAmount;
          taxBreakdownMap.set(key, prev);
        } else {
          ci.taxableBase = netAfterAllDiscounts;
          ci.taxAmount = 0;
          ci.lineTotal = netAfterAllDiscounts;
        }

        taxableAmountTotal += ci.taxableBase;
        taxTotal += ci.taxAmount;

        // Round display fields for item row consistency
        ci.lineGrossRounded = this.round(ci.lineGross, decimals);
        ci.itemDiscountRounded = this.round(ci.itemDiscountAmt, decimals);
        ci.taxAmountRounded = this.round(ci.taxAmount, decimals);
        ci.lineTotalRounded = this.round(ci.lineTotal, decimals);
      });

      // Pass 4: Shipping & Additional Charges
      let shippingAmount = 0;
      let shippingTax = 0;
      if (invoiceData.charges?.shipping?.enabled) {
        shippingAmount = this.safeNum(invoiceData.charges.shipping.amount, 0);
        const sRate = Math.min(100, this.safeNum(invoiceData.charges.shipping.taxRate, 0));
        if (shippingAmount > 0 && sRate > 0) {
          shippingTax = isInclusive
            ? shippingAmount - shippingAmount / (1 + sRate / 100)
            : shippingAmount * (sRate / 100);
          const key = `Shipping Tax||${sRate}`;
          const prev = taxBreakdownMap.get(key) || { category: 'Shipping Tax', label: '', rate: sRate, taxable: 0, tax: 0 };
          prev.taxable += isInclusive ? shippingAmount - shippingTax : shippingAmount;
          prev.tax += shippingTax;
          taxBreakdownMap.set(key, prev);
        }
      }

      let otherAmount = 0;
      let otherTax = 0;
      const otherLabel = (invoiceData.charges?.other?.label || '').trim() || 'Additional Charge';
      if (invoiceData.charges?.other?.enabled) {
        otherAmount = this.safeNum(invoiceData.charges.other.amount, 0);
        const oRate = Math.min(100, this.safeNum(invoiceData.charges.other.taxRate, 0));
        if (otherAmount > 0 && oRate > 0) {
          otherTax = isInclusive
            ? otherAmount - otherAmount / (1 + oRate / 100)
            : otherAmount * (oRate / 100);
          const key = `${otherLabel} Tax||${oRate}`;
          const prev = taxBreakdownMap.get(key) || { category: `${otherLabel} Tax`, label: '', rate: oRate, taxable: 0, tax: 0 };
          prev.taxable += isInclusive ? otherAmount - otherTax : otherAmount;
          prev.tax += otherTax;
          taxBreakdownMap.set(key, prev);
        }
      }

      const combinedTax = this.round(taxTotal + shippingTax + otherTax, decimals);
      const roundedGross = this.round(grossSubtotal, decimals);
      const roundedItemDisc = this.round(totalItemDiscounts, decimals);
      const roundedInvDisc = this.round(invoiceDiscountTotal, decimals);
      const roundedTaxable = this.round(taxableAmountTotal, decimals);
      const roundedShipping = this.round(shippingAmount, decimals);
      const roundedOther = this.round(otherAmount, decimals);

      const grandTotalRaw = isInclusive
        ? taxableAmountTotal + taxTotal + shippingAmount + otherAmount
        : taxableAmountTotal + taxTotal + shippingAmount + otherAmount + shippingTax + otherTax;

      const grandTotal = this.round(grandTotalRaw, decimals);

      const taxBreakdown = Array.from(taxBreakdownMap.values()).map((entry) => ({
        ...entry,
        taxableRounded: this.round(entry.taxable, decimals),
        taxRounded: this.round(entry.tax, decimals)
      }));

      return {
        currency,
        decimals,
        isInclusive,
        items: computedItems,
        grossSubtotal: roundedGross,
        itemDiscounts: roundedItemDisc,
        invoiceDiscount: roundedInvDisc,
        taxableAmount: roundedTaxable,
        taxTotal: combinedTax,
        shippingAmount: roundedShipping,
        otherLabel,
        otherAmount: roundedOther,
        grandTotal,
        taxBreakdown
      };
    }
  };

  /* ==========================================================================
     4. COLOR & CONTRAST ENGINE (Canvas PNG Dominant Color Extraction)
     ========================================================================== */
  const ColorEngine = {
    hexToRgb(hex) {
      const clean = (hex || '').replace('#', '').trim();
      if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 37, g: 99, b: 235 };
      return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16)
      };
    },

    rgbToHex(r, g, b) {
      const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
      return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
    },

    getLuminance({ r, g, b }) {
      const channel = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    },

    getContrastTokens(hexColor) {
      const rgb = this.hexToRgb(hexColor);
      const lum = this.getLuminance(rgb);
      // Contrast against white (#FFFFFF, lum = 1)
      const contrastWithWhite = (1.05) / (lum + 0.05);
      // Choose white or dark slate text on top of solid accent backgrounds
      const onAccentText = lum > 0.42 ? '#0F172A' : '#FFFFFF';
      // Ensure readable accent text on white paper
      let readableTextHex = hexColor;
      if (contrastWithWhite < 3.1) {
        // Darken proportionally for text legibility on white while keeping decorative accent intact
        readableTextHex = this.rgbToHex(rgb.r * 0.48, rgb.g * 0.48, rgb.b * 0.48);
      }
      const softBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.09)`;
      return {
        accent: hexColor,
        onAccentText,
        readableText: readableTextHex,
        softBg
      };
    },

    extractDominantColor(dataUrl) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            const maxDim = 96;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const buckets = new Map();

            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              const a = data[i + 3];

              // Ignore fully or mostly transparent pixels
              if (a < 90) continue;

              // Skip near-pure white pixels so white backgrounds don't dominate
              if (r > 242 && g > 242 && b > 242) continue;

              // Quantize to 24-step buckets to cluster brand colors
              const qr = Math.round(r / 24) * 24;
              const qg = Math.round(g / 24) * 24;
              const qb = Math.round(b / 24) * 24;
              const key = `${qr},${qg},${qb}`;

              // Favor saturated brand colors slightly over pure neutral grays
              const maxC = Math.max(r, g, b);
              const minC = Math.min(r, g, b);
              const saturation = maxC === 0 ? 0 : (maxC - minC) / maxC;
              const weight = (a / 255) * (1 + saturation * 1.8);

              const entry = buckets.get(key) || { weight: 0, rSum: 0, gSum: 0, bSum: 0, count: 0 };
              entry.weight += weight;
              entry.rSum += r * weight;
              entry.gSum += g * weight;
              entry.bSum += b * weight;
              entry.count += 1;
              buckets.set(key, entry);
            }

            if (buckets.size === 0) {
              resolve(DEFAULT_ACCENT);
              return;
            }

            let best = null;
            for (const entry of buckets.values()) {
              if (!best || entry.weight > best.weight) {
                best = entry;
              }
            }

            const hex = this.rgbToHex(
              best.rSum / best.weight,
              best.gSum / best.weight,
              best.bSum / best.weight
            );
            resolve(hex);
          } catch (_) {
            resolve(DEFAULT_ACCENT);
          }
        };
        img.onerror = () => resolve(DEFAULT_ACCENT);
        img.src = dataUrl;
      });
    }
  };

  /* ==========================================================================
     5. SAFE DOM HELPER & MULTI-PAGE DOCUMENT RENDERER
     ========================================================================== */
  const DOM = {
    el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    },
    hasText(val) {
      return typeof val === 'string' && val.trim().length > 0;
    },
    formatAddressLines(obj) {
      if (!obj) return [];
      const lines = [];
      if (this.hasText(obj.address)) lines.push(obj.address.trim());
      const cityStateZip = [obj.city, obj.state, obj.postalCode]
        .filter((v) => this.hasText(v))
        .map((v) => v.trim())
        .join(', ');
      if (cityStateZip) lines.push(cityStateZip);
      if (this.hasText(obj.country)) lines.push(obj.country.trim());
      return lines;
    }
  };

  const DocumentRenderer = {
    /**
     * Renders an invoice across 1 or more true A4 pages (210mm x 297mm)
     * Automatically overflows item rows onto subsequent pages with repeated headers
     * and keeps Totals + Payment + Notes intact without clipping or blank pages.
     */
    renderMultiPage(container, invoiceData, calc) {
      container.innerHTML = '';
      const template = invoiceData.design?.template || 'classic';
      const tokens = ColorEngine.getContrastTokens(invoiceData.design?.accentColor || DEFAULT_ACCENT);

      const createPage = (pageNum, isFirst) => {
        const page = DOM.el('article', `a4-page tpl-${template}`);
        page.style.setProperty('--doc-accent', tokens.accent);
        page.style.setProperty('--doc-accent-soft', tokens.softBg);
        page.style.setProperty('--doc-accent-text', tokens.onAccentText);
        page.style.setProperty('--doc-accent-readable', tokens.readableText);

        const body = DOM.el('div', 'a4-page-body');
        page.appendChild(body);

        if (isFirst) {
          if (template === 'modern') {
            body.appendChild(DOM.el('div', 'modern-top-ribbon'));
          }
          body.appendChild(this.buildFirstPageHeader(invoiceData, template));
        } else {
          const cont = DOM.el('div', 'continuation-bar');
          const left = DOM.el('strong', '', `${invoiceData.company.name || 'Invoice'} — ${invoiceData.invoice.number || ''}`);
          const right = DOM.el('span', '', `Continuation • Page ${pageNum}`);
          cont.append(left, right);
          body.appendChild(cont);
        }

        const footer = this.buildFooter(invoiceData);
        page.appendChild(footer);
        container.appendChild(page);
        return { page, body, footer };
      };

      let pageNum = 1;
      let current = createPage(pageNum, true);

      // Build Line Items Table
      const createTableSkeleton = () => {
        const table = DOM.el('table', 'inv-table');
        const thead = DOM.el('thead');
        const tr = DOM.el('tr');

        const hasItemDisc = calc.items.some((i) => i.itemDiscountRounded > 0);
        const hasItemTax = calc.items.some((i) => i.raw.tax?.enabled && i.raw.tax?.rate > 0);

        tr.appendChild(DOM.el('th', '', '#'));
        tr.appendChild(DOM.el('th', '', 'Item & Description'));
        tr.appendChild(DOM.el('th', 'num', 'Qty'));
        tr.appendChild(DOM.el('th', 'num', 'Rate'));
        if (hasItemDisc) tr.appendChild(DOM.el('th', 'num', 'Discount'));
        if (hasItemTax) tr.appendChild(DOM.el('th', 'num', 'Tax'));
        tr.appendChild(DOM.el('th', 'num', 'Amount'));

        thead.appendChild(tr);
        const tbody = DOM.el('tbody');
        table.append(thead, tbody);
        return { table, tbody, hasItemDisc, hasItemTax };
      };

      let tblObj = createTableSkeleton();
      current.body.appendChild(tblObj.table);

      const isOverflowing = (pageEl) => {
        // Check if scrollHeight exceeds fixed 297mm page height
        return pageEl.scrollHeight > pageEl.clientHeight + 2;
      };

      calc.items.forEach((item, idx) => {
        const row = this.buildItemRow(item, idx + 1, calc, tblObj.hasItemDisc, tblObj.hasItemTax);
        tblObj.tbody.appendChild(row);

        // If adding this row caused page overflow (and it's not the very first row on a page)
        if (isOverflowing(current.page) && tblObj.tbody.children.length > 1) {
          tblObj.tbody.removeChild(row);
          pageNum += 1;
          current = createPage(pageNum, false);
          tblObj = createTableSkeleton();
          tblObj.tbody.appendChild(row);
          current.body.appendChild(tblObj.table);
        }
      });

      // Append Bottom Summary (Totals + Payment + Notes/Terms)
      const bottomSection = this.buildBottomSummary(invoiceData, calc);
      current.body.appendChild(bottomSection);

      if (isOverflowing(current.page)) {
        current.body.removeChild(bottomSection);
        pageNum += 1;
        current = createPage(pageNum, false);
        current.body.appendChild(bottomSection);
      }

      // Apply multi-page numbering only when total pages > 1
      const allPages = container.querySelectorAll('.a4-page');
      const totalPages = allPages.length;
      allPages.forEach((pg, i) => {
        const numSlot = pg.querySelector('.page-number-slot');
        if (numSlot) {
          numSlot.textContent = totalPages > 1 ? `Page ${i + 1} of ${totalPages}` : '';
        }
      });
    },

    buildCompanyBlock(company, includeName = true) {
      const wrap = DOM.el('div', 'company-info-block');
      if (includeName && DOM.hasText(company.name)) {
        wrap.appendChild(DOM.el('div', 'company-name-main', company.name.trim()));
      }
      DOM.formatAddressLines(company).forEach((line) => {
        wrap.appendChild(DOM.el('div', '', line));
      });
      const contacts = [];
      if (DOM.hasText(company.phone)) contacts.push(`Tel: ${company.phone.trim()}`);
      if (DOM.hasText(company.email)) contacts.push(company.email.trim());
      if (contacts.length) wrap.appendChild(DOM.el('div', '', contacts.join(' • ')));

      if (DOM.hasText(company.website)) wrap.appendChild(DOM.el('div', '', company.website.trim()));
      if (DOM.hasText(company.taxNumber)) wrap.appendChild(DOM.el('div', '', `Tax / GSTIN: ${company.taxNumber.trim()}`));
      if (DOM.hasText(company.registrationNumber)) wrap.appendChild(DOM.el('div', '', `Reg. No: ${company.registrationNumber.trim()}`));
      if (DOM.hasText(company.extra)) wrap.appendChild(DOM.el('div', '', company.extra.trim()));
      return wrap;
    },

    buildClientBlock(client) {
      const wrap = DOM.el('div', 'client-info-block');
      if (DOM.hasText(client.name)) {
        wrap.appendChild(DOM.el('strong', '', client.name.trim()));
      }
      if (DOM.hasText(client.company)) {
        const compEl = DOM.el('div', '', client.company.trim());
        if (!DOM.hasText(client.name)) compEl.style.fontWeight = '700';
        wrap.appendChild(compEl);
      }
      DOM.formatAddressLines(client).forEach((line) => {
        wrap.appendChild(DOM.el('div', '', line));
      });
      const contacts = [];
      if (DOM.hasText(client.phone)) contacts.push(client.phone.trim());
      if (DOM.hasText(client.email)) contacts.push(client.email.trim());
      if (contacts.length) wrap.appendChild(DOM.el('div', '', contacts.join(' • ')));

      if (DOM.hasText(client.taxNumber)) wrap.appendChild(DOM.el('div', '', `Tax / GSTIN: ${client.taxNumber.trim()}`));
      if (DOM.hasText(client.extra)) wrap.appendChild(DOM.el('div', '', client.extra.trim()));
      return wrap;
    },

    hasAnyClientData(client) {
      if (!client) return false;
      return ['name', 'company', 'address', 'city', 'state', 'postalCode', 'country', 'phone', 'email', 'taxNumber', 'extra']
        .some((k) => DOM.hasText(client[k]));
    },

    getMetaEntries(inv) {
      const entries = [];
      if (DOM.hasText(inv.number)) entries.push(['Invoice #', inv.number.trim()]);
      if (DOM.hasText(inv.issueDate)) entries.push(['Issue Date', inv.issueDate.trim()]);
      if (DOM.hasText(inv.dueDate)) entries.push(['Due Date', inv.dueDate.trim()]);
      if (DOM.hasText(inv.purchaseOrder)) entries.push(['PO Number', inv.purchaseOrder.trim()]);
      if (DOM.hasText(inv.reference)) entries.push(['Reference', inv.reference.trim()]);
      if (DOM.hasText(inv.deliveryDate)) entries.push(['Delivery Date', inv.deliveryDate.trim()]);
      return entries;
    },

    buildFirstPageHeader(data, template) {
      const { company, client, invoice } = data;
      const docHeadingText = DOM.hasText(invoice.type) ? invoice.type.trim() : 'INVOICE';
      const metaEntries = this.getMetaEntries(invoice);
      const hasClient = this.hasAnyClientData(client);

      if (template === 'classic') {
        const frag = document.createDocumentFragment();
        const header = DOM.el('div', 'classic-header');

        const left = DOM.el('div');
        if (company.logo) {
          const img = DOM.el('img', 'doc-logo');
          img.src = company.logo;
          img.alt = company.name || 'Company Logo';
          left.appendChild(img);
        }
        left.appendChild(this.buildCompanyBlock(company, true));

        const right = DOM.el('div');
        right.appendChild(DOM.el('h2', 'doc-type-heading', docHeadingText));
        if (metaEntries.length) {
          const mTable = DOM.el('table', 'meta-table');
          metaEntries.forEach(([k, v]) => {
            const tr = DOM.el('tr');
            tr.append(DOM.el('td', '', k), DOM.el('td', '', v));
            mTable.appendChild(tr);
          });
          right.appendChild(mTable);
        }
        header.append(left, right);
        frag.appendChild(header);

        if (hasClient) {
          const billBox = DOM.el('div', 'bill-to-box');
          billBox.appendChild(DOM.el('div', 'bill-to-banner', 'Bill To'));
          const content = DOM.el('div', 'bill-to-content');
          content.appendChild(this.buildClientBlock(client));
          billBox.appendChild(content);
          frag.appendChild(billBox);
        }
        return frag;
      }

      if (template === 'modern') {
        const frag = document.createDocumentFragment();
        const header = DOM.el('div', 'modern-header');

        const left = DOM.el('div');
        left.appendChild(DOM.el('h2', 'doc-type-heading', docHeadingText));
        if (DOM.hasText(invoice.number)) {
          left.appendChild(DOM.el('div', 'modern-inv-badge', `# ${invoice.number.trim()}`));
        }

        const right = DOM.el('div');
        right.style.textAlign = 'right';
        if (company.logo) {
          const img = DOM.el('img', 'doc-logo');
          img.style.marginLeft = 'auto';
          img.src = company.logo;
          img.alt = company.name || 'Company Logo';
          right.appendChild(img);
        }
        header.append(left, right);
        frag.appendChild(header);

        const parties = DOM.el('div', 'modern-parties');
        const fromCard = DOM.el('div', 'party-card');
        fromCard.appendChild(DOM.el('div', 'doc-section-title', 'From'));
        fromCard.appendChild(this.buildCompanyBlock(company, true));
        parties.appendChild(fromCard);

        if (hasClient) {
          const toCard = DOM.el('div', 'party-card');
          toCard.appendChild(DOM.el('div', 'doc-section-title', 'Billed To'));
          toCard.appendChild(this.buildClientBlock(client));
          parties.appendChild(toCard);
        }
        frag.appendChild(parties);

        const nonNumMeta = metaEntries.filter(([k]) => k !== 'Invoice #');
        if (nonNumMeta.length) {
          const strip = DOM.el('div', 'modern-meta-strip');
          nonNumMeta.forEach(([k, v]) => {
            const item = DOM.el('div');
            item.append(DOM.el('span', 'payment-k', `${k}: `), DOM.el('strong', '', v));
            strip.appendChild(item);
          });
          frag.appendChild(strip);
        }
        return frag;
      }

      // MINIMAL TEMPLATE
      const frag = document.createDocumentFragment();
      const header = DOM.el('div', 'minimal-header');
      const left = DOM.el('div');
      if (company.logo) {
        const img = DOM.el('img', 'doc-logo');
        img.src = company.logo;
        img.alt = company.name || 'Company Logo';
        left.appendChild(img);
      } else if (DOM.hasText(company.name)) {
        left.appendChild(DOM.el('strong', '', company.name.trim()));
      }
      header.append(left, DOM.el('h2', 'doc-type-heading', docHeadingText));
      frag.appendChild(header);

      const grid = DOM.el('div', 'minimal-sub-grid');
      const colFrom = DOM.el('div');
      colFrom.appendChild(DOM.el('div', 'doc-section-title', 'Issued By'));
      colFrom.appendChild(this.buildCompanyBlock(company, true));
      grid.appendChild(colFrom);

      const colTo = DOM.el('div');
      if (hasClient) {
        colTo.appendChild(DOM.el('div', 'doc-section-title', 'Billed To'));
        colTo.appendChild(this.buildClientBlock(client));
      }
      grid.appendChild(colTo);

      const colMeta = DOM.el('div');
      if (metaEntries.length) {
        colMeta.appendChild(DOM.el('div', 'doc-section-title', 'Details'));
        metaEntries.forEach(([k, v]) => {
          const line = DOM.el('div');
          line.append(DOM.el('span', 'payment-k', `${k}: `), DOM.el('span', 'payment-v', v));
          colMeta.appendChild(line);
        });
      }
      grid.appendChild(colMeta);

      frag.appendChild(grid);
      return frag;
    },

    buildItemRow(item, index, calc, showDisc, showTax) {
      const tr = DOM.el('tr');
      tr.appendChild(DOM.el('td', '', String(index)));

      const descTd = DOM.el('td');
      const title = DOM.hasText(item.raw.name) ? item.raw.name.trim() : 'Untitled Item';
      descTd.appendChild(DOM.el('div', 'item-title-cell', title));
      if (DOM.hasText(item.raw.description)) {
        descTd.appendChild(DOM.el('div', 'item-desc-cell', item.raw.description.trim()));
      }
      tr.appendChild(descTd);

      const qtyText = DOM.hasText(item.raw.unit)
        ? `${item.qty} ${item.raw.unit.trim()}`
        : String(item.qty);
      tr.appendChild(DOM.el('td', 'num', qtyText));
      tr.appendChild(DOM.el('td', 'num', CalculationEngine.formatCurrency(item.price, calc.currency)));

      if (showDisc) {
        const discStr = item.itemDiscountRounded > 0
          ? `-${CalculationEngine.formatCurrency(item.itemDiscountRounded, calc.currency)}`
          : '—';
        tr.appendChild(DOM.el('td', 'num', discStr));
      }

      if (showTax) {
        const rate = item.raw.tax?.enabled ? CalculationEngine.safeNum(item.raw.tax?.rate, 0) : 0;
        const taxStr = rate > 0
          ? `${rate}% (${CalculationEngine.formatCurrency(item.taxAmountRounded, calc.currency)})`
          : '—';
        tr.appendChild(DOM.el('td', 'num', taxStr));
      }

      tr.appendChild(DOM.el('td', 'num', CalculationEngine.formatCurrency(item.lineTotalRounded, calc.currency)));
      return tr;
    },

    buildBottomSummary(data, calc) {
      const grid = DOM.el('div', 'inv-bottom-grid');

      // Left column: Payment Information, Notes, Terms
      const leftCol = DOM.el('div');

      const payEntries = [];
      const p = data.payment || {};
      if (DOM.hasText(p.method)) payEntries.push(['Method', p.method.trim()]);
      if (DOM.hasText(p.bankName)) payEntries.push(['Bank', p.bankName.trim()]);
      if (DOM.hasText(p.accountHolder)) payEntries.push(['Account Name', p.accountHolder.trim()]);
      if (DOM.hasText(p.accountNumber)) payEntries.push(['Account No.', p.accountNumber.trim()]);
      if (DOM.hasText(p.ifsc)) payEntries.push(['IFSC / Routing', p.ifsc.trim()]);
      if (DOM.hasText(p.swift)) payEntries.push(['SWIFT / BIC', p.swift.trim()]);
      if (DOM.hasText(p.upi)) payEntries.push(['UPI / ID', p.upi.trim()]);

      if (payEntries.length > 0 || DOM.hasText(p.instructions)) {
        const payBlock = DOM.el('div', 'doc-section-block');
        payBlock.appendChild(DOM.el('div', 'doc-section-title', 'Payment Details'));
        if (payEntries.length > 0) {
          const kv = DOM.el('div', 'payment-kv-grid');
          payEntries.forEach(([k, v]) => {
            kv.append(DOM.el('span', 'payment-k', `${k}:`), DOM.el('span', 'payment-v', v));
          });
          payBlock.appendChild(kv);
        }
        if (DOM.hasText(p.instructions)) {
          const instr = DOM.el('div', 'multiline-text', p.instructions.trim());
          instr.style.marginTop = '4px';
          payBlock.appendChild(instr);
        }
        leftCol.appendChild(payBlock);
      }

      if (DOM.hasText(data.notes)) {
        const notesBlock = DOM.el('div', 'doc-section-block');
        notesBlock.appendChild(DOM.el('div', 'doc-section-title', 'Notes'));
        notesBlock.appendChild(DOM.el('div', 'multiline-text', data.notes.trim()));
        leftCol.appendChild(notesBlock);
      }

      if (DOM.hasText(data.terms)) {
        const termsBlock = DOM.el('div', 'doc-section-block');
        termsBlock.appendChild(DOM.el('div', 'doc-section-title', 'Terms & Conditions'));
        termsBlock.appendChild(DOM.el('div', 'multiline-text', data.terms.trim()));
        leftCol.appendChild(termsBlock);
      }

      // Right column: Financial Totals Box
      const rightCol = DOM.el('div', 'totals-box');
      const fmt = (n) => CalculationEngine.formatCurrency(n, calc.currency);

      const addTotalRow = (label, value, extraClass = '') => {
        const row = DOM.el('div', `total-row ${extraClass}`.trim());
        row.append(DOM.el('span', '', label), DOM.el('span', '', value));
        rightCol.appendChild(row);
      };

      addTotalRow('Subtotal', fmt(calc.grossSubtotal));

      if (calc.itemDiscounts > 0) {
        addTotalRow('Item Discounts', `-${fmt(calc.itemDiscounts)}`);
      }
      if (calc.invoiceDiscount > 0) {
        const discLabel = data.discount?.type === 'percentage'
          ? `Discount (${CalculationEngine.safeNum(data.discount.value, 0)}%)`
          : 'Invoice Discount';
        addTotalRow(discLabel, `-${fmt(calc.invoiceDiscount)}`);
      }

      if (calc.taxTotal > 0) {
        const taxHeaderLabel = calc.isInclusive ? 'Included Tax' : 'Tax Total';
        addTotalRow(taxHeaderLabel, fmt(calc.taxTotal));

        if (data.taxSettings?.taxSummaryEnabled && calc.taxBreakdown.length > 0) {
          calc.taxBreakdown.forEach((tb) => {
            const name = tb.label ? `${tb.category} (${tb.label})` : tb.category;
            addTotalRow(`${name} @ ${tb.rate}%`, fmt(tb.taxRounded), 'sub-tax');
          });
        }
      }

      if (data.charges?.shipping?.enabled && calc.shippingAmount > 0) {
        addTotalRow('Shipping', fmt(calc.shippingAmount));
      }

      if (data.charges?.other?.enabled && calc.otherAmount > 0) {
        addTotalRow(calc.otherLabel, fmt(calc.otherAmount));
      }

      addTotalRow('Total Due', fmt(calc.grandTotal), 'grand-total');

      grid.append(leftCol, rightCol);
      return grid;
    },

    buildFooter(data) {
      const footer = DOM.el('footer', 'a4-page-footer');
      const customText = DOM.hasText(data.footerText) ? data.footerText.trim() : '';
      footer.appendChild(DOM.el('span', '', customText));
      footer.appendChild(DOM.el('span', 'page-number-slot', ''));
      return footer;
    }
  };

  /* ==========================================================================
     6. DEDICATED EXPORT ENGINE (PDF & High-Res JPG)
     ========================================================================== */
  const ExportEngine = {
    sanitizeFilename(raw) {
      const cleaned = (raw || 'Invoice')
        .trim()
        .replace(/[^a-zA-Z0-9\-_]+/g, '-')
        .replace(/^-+|-+$/g, '');
      return cleaned || 'Invoice';
    },

    async waitForAssets(container) {
      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (_) {}
      }
      const imgs = Array.from(container.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((res) => {
            img.onload = res;
            img.onerror = res;
          });
        })
      );
    },

    async renderPagesToCanvases(invoiceData, calc) {
      if (typeof window.html2canvas !== 'function') {
        throw new Error('Export library (html2canvas) failed to load. Check your internet connection or reload the page.');
      }
      const sandbox = document.getElementById('exportSandbox');
      DocumentRenderer.renderMultiPage(sandbox, invoiceData, calc);
      await this.waitForAssets(sandbox);

      const pageElements = Array.from(sandbox.querySelectorAll('.a4-page'));
      if (pageElements.length === 0) {
        throw new Error('No invoice pages generated for export.');
      }

      const canvases = [];
      for (const pageEl of pageElements) {
        const canvas = await window.html2canvas(pageEl, {
          scale: 2.2, // Crisp 210+ DPI print quality
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false
        });
        canvases.push(canvas);
      }
      sandbox.innerHTML = '';
      return canvases;
    },

    async downloadPDF(invoiceData, calc) {
      if (!window.jspdf || !window.jspdf.jsPDF) {
        throw new Error('PDF library (jsPDF) failed to load. Check your connection or use the Print button to Save as PDF.');
      }
      const canvases = await this.renderPagesToCanvases(invoiceData, calc);
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true
      });

      canvases.forEach((canvas, idx) => {
        if (idx > 0) pdf.addPage('a4', 'portrait');
        const imgData = canvas.toDataURL('image/jpeg', 0.96);
        pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      });

      const baseName = this.sanitizeFilename(`Invoice-${invoiceData.invoice.number || 'Draft'}`);
      pdf.save(`${baseName}.pdf`);
    },

    async downloadJPG(invoiceData, calc) {
      const canvases = await this.renderPagesToCanvases(invoiceData, calc);
      const baseName = this.sanitizeFilename(`Invoice-${invoiceData.invoice.number || 'Draft'}`);

      canvases.forEach((canvas, idx) => {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = canvases.length > 1
          ? `${baseName}-Page-${idx + 1}.jpg`
          : `${baseName}.jpg`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      });
      return canvases.length;
    }
  };

  /* ==========================================================================
     7. MAIN APPLICATION CONTROLLER
     ========================================================================== */
  const AppController = {
    state: {
      invoice: createDefaultInvoice(),
      savedInvoices: [],
      zoom: 1,
      autoFit: true,
      autosaveTimer: null,
      isExporting: false
    },

    async init() {
      this.bindStaticEvents();
      this.setupResponsiveZoom();

      try {
        await StorageEngine.init();
        const prefs = StorageEngine.getPrefs();
        this.state.savedInvoices = await StorageEngine.getAllInvoices();
        this.updateSavedCountBadge();

        if (prefs.lastInvoiceId) {
          const existing = await StorageEngine.getInvoiceById(prefs.lastInvoiceId);
          if (existing) {
            this.state.invoice = existing;
          } else {
            this.state.invoice = createDefaultInvoice(this.generateNextInvoiceNumber(), prefs.defaultTemplate || 'classic');
          }
        } else {
          this.state.invoice = createDefaultInvoice(this.generateNextInvoiceNumber(), prefs.defaultTemplate || 'classic');
        }
      } catch (err) {
        this.setSaveStatus('error', 'Storage unavailable');
        this.showToast('Browser storage restricted. Invoices can still be created and exported.', 'warning');
      }

      this.syncFormFromState();
      this.renderLineItemsEditor();
      this.updatePreview();
      this.checkDuplicateInvoiceNumber();
    },

    generateNextInvoiceNumber() {
      const year = new Date().getFullYear();
      const prefix = `INV-${year}-`;
      let maxSeq = 0;
      this.state.savedInvoices.forEach((inv) => {
        const num = inv.invoice?.number || '';
        if (num.startsWith(prefix)) {
          const tail = parseInt(num.slice(prefix.length), 10);
          if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
        }
      });
      return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
    },

    setNestedValue(obj, path, value) {
      const parts = path.split('.');
      let curr = obj;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!curr[parts[i]]) curr[parts[i]] = {};
        curr = curr[parts[i]];
      }
      curr[parts[parts.length - 1]] = value;
    },

    getNestedValue(obj, path) {
      return path.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), obj);
    },

    /* ---------------- Event Bindings ---------------- */
    bindStaticEvents() {
      // Bound form fields via data-path
      document.querySelectorAll('[data-path]').forEach((el) => {
        const eventType = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
        el.addEventListener(eventType, (e) => {
          const path = e.target.getAttribute('data-path');
          const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
          this.setNestedValue(this.state.invoice, path, val);

          if (path === 'discount.enabled') {
            document.getElementById('invDiscountFields').classList.toggle('hidden', !val);
          } else if (path === 'charges.shipping.enabled') {
            document.getElementById('shippingFields').classList.toggle('hidden', !val);
          } else if (path === 'charges.other.enabled') {
            document.getElementById('otherChargeFields').classList.toggle('hidden', !val);
          } else if (path === 'invoice.number') {
            this.checkDuplicateInvoiceNumber();
          } else if (path === 'invoice.currency') {
            this.renderLineItemsEditor();
          }

          this.updatePreview();
          this.scheduleAutosave();
        });
      });

      // Template Switching (Strictly preserves all data & calculations)
      document.querySelectorAll('.template-card').forEach((card) => {
        card.addEventListener('click', () => {
          const tpl = card.getAttribute('data-template');
          this.state.invoice.design.template = tpl;
          StorageEngine.savePrefs({ defaultTemplate: tpl });
          this.updateTemplateSelectorUI();
          this.updatePreview();
          this.scheduleAutosave();
        });
      });

      // Logo Upload & Removal
      const logoInput = document.getElementById('logoFileInput');
      const dropzone = document.getElementById('logoDropzone');
      document.getElementById('btnUploadLogo').addEventListener('click', () => logoInput.click());
      dropzone.addEventListener('click', () => logoInput.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          logoInput.click();
        }
      });

      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '#2563eb';
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.style.borderColor = '';
      });
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '';
        if (e.dataTransfer?.files?.[0]) {
          this.handleLogoFile(e.dataTransfer.files[0]);
        }
      });

      logoInput.addEventListener('change', (e) => {
        if (e.target.files?.[0]) {
          this.handleLogoFile(e.target.files[0]);
          logoInput.value = '';
        }
      });

      document.getElementById('btnRemoveLogo').addEventListener('click', () => {
        this.state.invoice.company.logo = null;
        this.state.invoice.design.extractedColor = null;
        if (this.state.invoice.design.autoColor) {
          this.state.invoice.design.accentColor = DEFAULT_ACCENT;
        }
        this.updateLogoAndColorUI();
        this.updatePreview();
        this.scheduleAutosave();
      });

      // Accent Color Controls
      document.getElementById('accentColorPicker').addEventListener('input', (e) => {
        this.state.invoice.design.accentColor = e.target.value.toUpperCase();
        this.state.invoice.design.autoColor = false;
        this.updateLogoAndColorUI();
        this.updatePreview();
        this.scheduleAutosave();
      });

      document.getElementById('btnResetAutoColor').addEventListener('click', () => {
        this.state.invoice.design.autoColor = true;
        this.state.invoice.design.accentColor = this.state.invoice.design.extractedColor || DEFAULT_ACCENT;
        this.updateLogoAndColorUI();
        this.updatePreview();
        this.scheduleAutosave();
        this.showToast('Reset to automatic brand accent color.', 'success');
      });

      // Add Line Item
      document.getElementById('btnAddItem').addEventListener('click', () => {
        this.state.invoice.items.push(createEmptyItem());
        this.renderLineItemsEditor();
        this.updatePreview();
        this.scheduleAutosave();
      });

      // Top Navigation Actions
      document.getElementById('btnNewInvoice').addEventListener('click', () => this.promptNewInvoice());
      document.getElementById('btnModalNewInvoice').addEventListener('click', () => {
        this.closeSavedModal();
        this.promptNewInvoice();
      });

      document.getElementById('btnSavedInvoices').addEventListener('click', () => this.openSavedModal());
      document.getElementById('btnCloseSavedModal').addEventListener('click', () => this.closeSavedModal());
      document.getElementById('savedSearchInput').addEventListener('input', (e) => {
        this.renderSavedInvoicesList(e.target.value);
      });

      document.getElementById('btnPrint').addEventListener('click', () => {
        window.print();
      });

      document.getElementById('btnDownloadPdf').addEventListener('click', () => this.handleExport('pdf'));
      document.getElementById('btnDownloadJpg').addEventListener('click', () => this.handleExport('jpg'));

      // Mobile Editor / Preview Tabs
      document.querySelectorAll('.mobile-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
          const view = tab.getAttribute('data-view');
          document.getElementById('workspaceRoot').setAttribute('data-mobile-view', view);
          document.querySelectorAll('.mobile-tab').forEach((t) => {
            const active = t === tab;
            t.classList.toggle('active', active);
            t.setAttribute('aria-selected', String(active));
          });
          if (view === 'preview') this.fitPreviewToViewport();
        });
      });

      // Preview Zoom Controls
      document.getElementById('btnZoomIn').addEventListener('click', () => {
        this.state.autoFit = false;
        this.setZoom(Math.min(1.4, +(this.state.zoom + 0.1).toFixed(2)));
      });
      document.getElementById('btnZoomOut').addEventListener('click', () => {
        this.state.autoFit = false;
        this.setZoom(Math.max(0.4, +(this.state.zoom - 0.1).toFixed(2)));
      });
      document.getElementById('btnZoomFit').addEventListener('click', () => {
        this.state.autoFit = true;
        this.fitPreviewToViewport();
      });
    },

    /* ---------------- Logo & Color Handling ---------------- */
    async handleLogoFile(file) {
      const errBox = document.getElementById('logoErrorMsg');
      errBox.classList.add('hidden');

      if (file.type !== 'image/png') {
        errBox.textContent = 'Invalid file format. Please upload a transparent PNG image (.png).';
        errBox.classList.remove('hidden');
        return;
      }

      if (file.size > MAX_LOGO_BYTES) {
        errBox.textContent = 'File exceeds the 5 MB size limit. Please choose a smaller PNG.';
        errBox.classList.remove('hidden');
        return;
      }

      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to read image file.'));
          reader.readAsDataURL(file);
        });

        // Verify image actually decodes cleanly
        await new Promise((resolve, reject) => {
          const probe = new Image();
          probe.onload = resolve;
          probe.onerror = () => reject(new Error('Corrupted PNG image file.'));
          probe.src = dataUrl;
        });

        this.state.invoice.company.logo = dataUrl;
        const extracted = await ColorEngine.extractDominantColor(dataUrl);
        this.state.invoice.design.extractedColor = extracted;

        if (this.state.invoice.design.autoColor) {
          this.state.invoice.design.accentColor = extracted;
        }

        this.updateLogoAndColorUI();
        this.updatePreview();
        this.scheduleAutosave();
        this.showToast('PNG logo uploaded and brand color extracted.', 'success');
      } catch (err) {
        errBox.textContent = err.message || 'Unable to process PNG logo.';
        errBox.classList.remove('hidden');
      }
    },

    updateLogoAndColorUI() {
      const { company, design } = this.state.invoice;
      const previewImg = document.getElementById('editorLogoPreview');
      const placeholder = document.getElementById('editorLogoPlaceholder');
      const removeBtn = document.getElementById('btnRemoveLogo');

      if (company.logo) {
        previewImg.src = company.logo;
        previewImg.classList.remove('hidden');
        placeholder.classList.add('hidden');
        removeBtn.classList.remove('hidden');
      } else {
        previewImg.removeAttribute('src');
        previewImg.classList.add('hidden');
        placeholder.classList.remove('hidden');
        removeBtn.classList.add('hidden');
      }

      const color = design.accentColor || DEFAULT_ACCENT;
      document.getElementById('accentColorPicker').value = color;
      document.getElementById('accentHexDisplay').textContent = color;
      const modeBadge = document.getElementById('colorModeBadge');
      if (!design.autoColor) {
        modeBadge.textContent = 'Manual';
      } else if (design.extractedColor) {
        modeBadge.textContent = 'Logo Auto';
      } else {
        modeBadge.textContent = 'Default';
      }
    },

    updateTemplateSelectorUI() {
      const currentTpl = this.state.invoice.design?.template || 'classic';
      document.querySelectorAll('.template-card').forEach((card) => {
        const active = card.getAttribute('data-template') === currentTpl;
        card.classList.toggle('active', active);
        card.setAttribute('aria-checked', String(active));
      });
    },

    syncFormFromState() {
      document.querySelectorAll('[data-path]').forEach((el) => {
        const path = el.getAttribute('data-path');
        const val = this.getNestedValue(this.state.invoice, path);
        if (el.type === 'checkbox') {
          el.checked = Boolean(val);
        } else {
          el.value = val ?? '';
        }
      });

      document.getElementById('invDiscountFields').classList.toggle('hidden', !this.state.invoice.discount?.enabled);
      document.getElementById('shippingFields').classList.toggle('hidden', !this.state.invoice.charges?.shipping?.enabled);
      document.getElementById('otherChargeFields').classList.toggle('hidden', !this.state.invoice.charges?.other?.enabled);

      this.updateTemplateSelectorUI();
      this.updateLogoAndColorUI();
    },

    /* ---------------- Dynamic Line Items Editor ---------------- */
    renderLineItemsEditor() {
      const container = document.getElementById('lineItemsContainer');
      container.innerHTML = '';
      const calc = CalculationEngine.calculate(this.state.invoice);

      this.state.invoice.items.forEach((item, index) => {
        const computed = calc.items[index];
        const box = DOM.el('div', 'item-editor-box');

        // Header Row
        const header = DOM.el('div', 'item-box-header');
        header.appendChild(DOM.el('span', 'item-index-badge', `Item #${index + 1}`));

        const actions = DOM.el('div', 'item-box-actions');
        const totalBadge = DOM.el(
          'span',
          'item-line-total',
          CalculationEngine.formatCurrency(computed ? computed.lineTotalRounded : 0, calc.currency)
        );
        totalBadge.setAttribute('data-item-total-id', item.id);
        actions.appendChild(totalBadge);

        const mkActionBtn = (label, title, onClick, disabled = false) => {
          const b = DOM.el('button', 'btn btn-secondary btn-xs', label);
          b.type = 'button';
          b.title = title;
          b.disabled = disabled;
          b.addEventListener('click', onClick);
          return b;
        };

        actions.appendChild(mkActionBtn('↑', 'Move item up', () => this.moveItem(index, -1), index === 0));
        actions.appendChild(mkActionBtn('↓', 'Move item down', () => this.moveItem(index, 1), index === this.state.invoice.items.length - 1));
        actions.appendChild(mkActionBtn('Copy', 'Duplicate item', () => this.duplicateItem(index)));
        actions.appendChild(mkActionBtn('✕', 'Remove item', () => this.removeItem(index), this.state.invoice.items.length <= 1));

        header.appendChild(actions);
        box.appendChild(header);

        // Item Name & Description
        const mainGrid = DOM.el('div', 'item-grid-main');
        const nameField = DOM.el('div', 'field col-span-2');
        const nameInput = DOM.el('input');
        nameInput.type = 'text';
        nameInput.placeholder = 'Item or service name';
        nameInput.value = item.name || '';
        nameInput.addEventListener('input', (e) => {
          item.name = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        });
        nameField.appendChild(nameInput);

        const descField = DOM.el('div', 'field col-span-2');
        const descInput = DOM.el('textarea');
        descInput.rows = 2;
        descInput.placeholder = 'Optional detailed description';
        descInput.value = item.description || '';
        descInput.addEventListener('input', (e) => {
          item.description = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        });
        descField.appendChild(descInput);
        mainGrid.append(nameField, descField);
        box.appendChild(mainGrid);

        // Metrics Grid: Qty, Unit, Price, Item Discount
        const metricsGrid = DOM.el('div', 'item-grid-metrics');

        const mkNumField = (labelText, val, step, onVal) => {
          const f = DOM.el('div', 'field');
          f.appendChild(DOM.el('label', '', labelText));
          const inp = DOM.el('input');
          inp.type = 'number';
          inp.min = '0';
          inp.step = step;
          inp.value = val;
          inp.addEventListener('input', (e) => {
            onVal(e.target.value);
            this.validateItems();
            this.refreshItemTotalsDisplay();
            this.updatePreview();
            this.scheduleAutosave();
          });
          f.appendChild(inp);
          return f;
        };

        metricsGrid.appendChild(mkNumField('Quantity', item.quantity, 'any', (v) => {
          item.quantity = v === '' ? 0 : Math.max(0, parseFloat(v) || 0);
        }));

        const unitField = DOM.el('div', 'field');
        unitField.appendChild(DOM.el('label', '', 'Unit'));
        const unitInp = DOM.el('input');
        unitInp.type = 'text';
        unitInp.placeholder = 'pcs / hrs';
        unitInp.value = item.unit || '';
        unitInp.addEventListener('input', (e) => {
          item.unit = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        });
        unitField.appendChild(unitInp);
        metricsGrid.appendChild(unitField);

        metricsGrid.appendChild(mkNumField('Unit Price', item.unitPrice, 'any', (v) => {
          item.unitPrice = v === '' ? 0 : Math.max(0, parseFloat(v) || 0);
        }));

        // Item Discount
        const discField = DOM.el('div', 'field');
        discField.appendChild(DOM.el('label', '', `Disc (${item.discount?.type === 'fixed' ? 'Fixed' : '%'})`));
        const discRow = DOM.el('div');
        discRow.style.display = 'flex';
        discRow.style.gap = '3px';
        const discInp = DOM.el('input');
        discInp.type = 'number';
        discInp.min = '0';
        discInp.step = 'any';
        discInp.value = item.discount?.value ?? 0;
        discInp.addEventListener('input', (e) => {
          if (!item.discount) item.discount = { type: 'percentage', value: 0 };
          item.discount.value = e.target.value === '' ? 0 : Math.max(0, parseFloat(e.target.value) || 0);
          this.validateItems();
          this.refreshItemTotalsDisplay();
          this.updatePreview();
          this.scheduleAutosave();
        });
        const discTypeBtn = DOM.el('button', 'btn btn-secondary btn-xs', item.discount?.type === 'fixed' ? '$' : '%');
        discTypeBtn.type = 'button';
        discTypeBtn.title = 'Toggle Percentage / Fixed item discount';
        discTypeBtn.addEventListener('click', () => {
          if (!item.discount) item.discount = { type: 'percentage', value: 0 };
          item.discount.type = item.discount.type === 'fixed' ? 'percentage' : 'fixed';
          this.renderLineItemsEditor();
          this.updatePreview();
          this.scheduleAutosave();
        });
        discRow.append(discInp, discTypeBtn);
        discField.appendChild(discRow);
        metricsGrid.appendChild(discField);
        box.appendChild(metricsGrid);

        // Item Tax Row
        const taxGrid = DOM.el('div', 'item-grid-tax');
        const taxCheckWrap = DOM.el('label', 'checkbox-inline');
        const taxCheck = DOM.el('input');
        taxCheck.type = 'checkbox';
        taxCheck.checked = Boolean(item.tax?.enabled);
        taxCheck.addEventListener('change', (e) => {
          if (!item.tax) item.tax = { enabled: false, rate: 0, label: '', category: 'GST' };
          item.tax.enabled = e.target.checked;
          this.refreshItemTotalsDisplay();
          this.updatePreview();
          this.scheduleAutosave();
        });
        taxCheckWrap.append(taxCheck, DOM.el('span', '', 'Apply Item Tax'));

        const taxCatSelect = DOM.el('select');
        ['GST', 'CGST', 'SGST', 'IGST', 'VAT', 'Tax'].forEach((cat) => {
          const opt = DOM.el('option', '', cat);
          opt.value = cat;
          if ((item.tax?.category || 'GST') === cat) opt.selected = true;
          taxCatSelect.appendChild(opt);
        });
        taxCatSelect.addEventListener('change', (e) => {
          if (!item.tax) item.tax = { enabled: true, rate: 0, label: '', category: 'GST' };
          item.tax.category = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        });

        const taxRateInp = DOM.el('input');
        taxRateInp.type = 'number';
        taxRateInp.min = '0';
        taxRateInp.max = '100';
        taxRateInp.step = 'any';
        taxRateInp.placeholder = 'Tax %';
        taxRateInp.value = item.tax?.rate ?? 0;
        taxRateInp.addEventListener('input', (e) => {
          if (!item.tax) item.tax = { enabled: true, rate: 0, label: '', category: 'GST' };
          item.tax.rate = e.target.value === '' ? 0 : Math.max(0, parseFloat(e.target.value) || 0);
          if (item.tax.rate > 0) {
            item.tax.enabled = true;
            taxCheck.checked = true;
          }
          this.validateItems();
          this.refreshItemTotalsDisplay();
          this.updatePreview();
          this.scheduleAutosave();
        });

        taxGrid.append(taxCheckWrap, taxCatSelect, taxRateInp);
        box.appendChild(taxGrid);

        container.appendChild(box);
      });
    },

    refreshItemTotalsDisplay() {
      const calc = CalculationEngine.calculate(this.state.invoice);
      calc.items.forEach((ci) => {
        const badge = document.querySelector(`[data-item-total-id="${ci.raw.id}"]`);
        if (badge) {
          badge.textContent = CalculationEngine.formatCurrency(ci.lineTotalRounded, calc.currency);
        }
      });
    },

    validateItems() {
      const banner = document.getElementById('itemValidationBanner');
      const issues = [];
      this.state.invoice.items.forEach((it, idx) => {
        if (it.quantity < 0 || it.unitPrice < 0) {
          issues.push(`Item #${idx + 1}: Quantity and unit price cannot be negative.`);
        }
        if (it.discount?.type === 'percentage' && it.discount?.value > 100) {
          issues.push(`Item #${idx + 1}: Percentage discount cannot exceed 100%.`);
        }
        if (it.tax?.enabled && (it.tax.rate < 0 || it.tax.rate > 100)) {
          issues.push(`Item #${idx + 1}: Tax rate must be between 0% and 100%.`);
        }
      });
      if (issues.length) {
        banner.textContent = issues[0];
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    },

    moveItem(index, delta) {
      const target = index + delta;
      const list = this.state.invoice.items;
      if (target < 0 || target >= list.length) return;
      [list[index], list[target]] = [list[target], list[index]];
      this.renderLineItemsEditor();
      this.updatePreview();
      this.scheduleAutosave();
    },

    duplicateItem(index) {
      const clone = JSON.parse(JSON.stringify(this.state.invoice.items[index]));
      clone.id = generateUUID();
      this.state.invoice.items.splice(index + 1, 0, clone);
      this.renderLineItemsEditor();
      this.updatePreview();
      this.scheduleAutosave();
    },

    removeItem(index) {
      if (this.state.invoice.items.length <= 1) return;
      this.state.invoice.items.splice(index, 1);
      this.renderLineItemsEditor();
      this.updatePreview();
      this.scheduleAutosave();
    },

    /* ---------------- Live Preview & Zoom ---------------- */
    updatePreview() {
      const target = document.getElementById('liveInvoiceRenderTarget');
      const calc = CalculationEngine.calculate(this.state.invoice);
      DocumentRenderer.renderMultiPage(target, this.state.invoice, calc);

      const pageCount = target.querySelectorAll('.a4-page').length;
      const totalStr = CalculationEngine.formatCurrency(calc.grandTotal, calc.currency);
      document.getElementById('previewMetaSummary').textContent =
        `A4 • ${pageCount} ${pageCount === 1 ? 'Page' : 'Pages'} • Total: ${totalStr}`;

      if (this.state.autoFit) {
        this.fitPreviewToViewport();
      }
    },

    setupResponsiveZoom() {
      window.addEventListener('resize', () => {
        if (this.state.autoFit) this.fitPreviewToViewport();
      });
    },

    fitPreviewToViewport() {
      const viewport = document.getElementById('previewViewport');
      const stage = document.getElementById('previewStage');
      if (!viewport || !stage) return;
      const availWidth = viewport.clientWidth - 40;
      const a4WidthPx = 794; // 210mm at 96dpi
      if (availWidth > 100) {
        const ideal = Math.min(1, +(availWidth / a4WidthPx).toFixed(2));
        this.setZoom(Math.max(0.35, ideal));
      }
    },

    setZoom(zoomVal) {
      this.state.zoom = zoomVal;
      const stage = document.getElementById('previewStage');
      stage.style.transform = `scale(${zoomVal})`;
      document.getElementById('zoomLevelText').textContent = `${Math.round(zoomVal * 100)}%`;
    },

    /* ---------------- Autosave & Saved Invoices Manager ---------------- */
    setSaveStatus(state, text) {
      const badge = document.getElementById('saveStatusBadge');
      const label = document.getElementById('saveStatusText');
      badge.className = `save-badge status-${state}`;
      label.textContent = text;
    },

    scheduleAutosave() {
      this.setSaveStatus('saving', 'Saving...');
      clearTimeout(this.state.autosaveTimer);
      this.state.autosaveTimer = setTimeout(() => this.persistCurrentInvoice(), 550);
    },

    async persistCurrentInvoice() {
      try {
        const saved = await StorageEngine.saveInvoice(this.state.invoice);
        this.state.invoice = saved;
        StorageEngine.savePrefs({ lastInvoiceId: saved.id });
        this.state.savedInvoices = await StorageEngine.getAllInvoices();
        this.updateSavedCountBadge();
        this.checkDuplicateInvoiceNumber();
        this.setSaveStatus('saved', 'Saved locally');
      } catch (err) {
        this.setSaveStatus('error', 'Save failed');
        this.showToast('Failed to save invoice locally: ' + (err.message || 'Storage error'), 'error');
      }
    },

    updateSavedCountBadge() {
      document.getElementById('savedCountBadge').textContent = String(this.state.savedInvoices.length);
    },

    checkDuplicateInvoiceNumber() {
      const currentNum = (this.state.invoice.invoice?.number || '').trim().toLowerCase();
      const warn = document.getElementById('duplicateInvoiceWarning');
      if (!currentNum) {
        warn.classList.add('hidden');
        return;
      }
      const dup = this.state.savedInvoices.some(
        (inv) => inv.id !== this.state.invoice.id && (inv.invoice?.number || '').trim().toLowerCase() === currentNum
      );
      warn.classList.toggle('hidden', !dup);
    },

    promptNewInvoice() {
      this.openConfirmDialog({
        title: 'Create New Invoice',
        message: 'Your current invoice is saved in your local browser storage. Start a fresh blank invoice?',
        okLabel: 'Create New',
        onConfirm: async () => {
          await this.persistCurrentInvoice();
          const prefs = StorageEngine.getPrefs();
          const nextNum = this.generateNextInvoiceNumber();
          this.state.invoice = createDefaultInvoice(nextNum, prefs.defaultTemplate || 'classic');
          this.syncFormFromState();
          this.renderLineItemsEditor();
          this.updatePreview();
          await this.persistCurrentInvoice();
          this.showToast(`Created ${nextNum}`, 'success');
        }
      });
    },

    openSavedModal() {
      document.getElementById('savedSearchInput').value = '';
      this.renderSavedInvoicesList('');
      document.getElementById('savedInvoicesModal').classList.remove('hidden');
    },

    closeSavedModal() {
      document.getElementById('savedInvoicesModal').classList.add('hidden');
    },

    renderSavedInvoicesList(query) {
      const listEl = document.getElementById('savedInvoicesList');
      listEl.innerHTML = '';
      const q = (query || '').trim().toLowerCase();

      const filtered = this.state.savedInvoices.filter((inv) => {
        if (!q) return true;
        const haystack = [
          inv.invoice?.number,
          inv.client?.name,
          inv.client?.company,
          inv.company?.name
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      });

      if (filtered.length === 0) {
        const empty = DOM.el('p', 'helper-hint', q ? 'No matching saved invoices found.' : 'No saved invoices yet.');
        empty.style.textAlign = 'center';
        empty.style.padding = '24px';
        listEl.appendChild(empty);
        return;
      }

      filtered.forEach((inv) => {
        const calc = CalculationEngine.calculate(inv);
        const isCurrent = inv.id === this.state.invoice.id;
        const card = DOM.el('div', `saved-item-card ${isCurrent ? 'current' : ''}`);

        const meta = DOM.el('div', 'saved-item-meta');
        const clientLabel = inv.client?.company || inv.client?.name || 'No Client Specified';
        const titleText = `${inv.invoice?.number || 'Untitled'} — ${clientLabel}${isCurrent ? ' (Active)' : ''}`;
        meta.appendChild(DOM.el('h4', '', titleText));

        const subText = `Date: ${inv.invoice?.issueDate || 'N/A'} • Total: ${CalculationEngine.formatCurrency(calc.grandTotal, calc.currency)}`;
        meta.appendChild(DOM.el('p', '', subText));

        const actions = DOM.el('div', 'saved-item-actions');

        const loadBtn = DOM.el('button', 'btn btn-primary btn-xs', 'Open');
        loadBtn.type = 'button';
        loadBtn.addEventListener('click', () => {
          this.state.invoice = JSON.parse(JSON.stringify(inv));
          StorageEngine.savePrefs({ lastInvoiceId: inv.id });
          this.syncFormFromState();
          this.renderLineItemsEditor();
          this.updatePreview();
          this.checkDuplicateInvoiceNumber();
          this.closeSavedModal();
          this.showToast(`Loaded ${inv.invoice?.number || 'invoice'}`, 'success');
        });

        const renameBtn = DOM.el('button', 'btn btn-secondary btn-xs', 'Rename');
        renameBtn.type = 'button';
        renameBtn.addEventListener('click', () => {
          this.openConfirmDialog({
            title: 'Rename Invoice Number',
            message: 'Enter a new invoice number:',
            promptValue: inv.invoice?.number || '',
            okLabel: 'Save',
            onConfirm: async (newVal) => {
              const trimmed = (newVal || '').trim();
              if (!trimmed) return;
              inv.invoice.number = trimmed;
              await StorageEngine.saveInvoice(inv);
              if (inv.id === this.state.invoice.id) {
                this.state.invoice.invoice.number = trimmed;
                this.syncFormFromState();
                this.updatePreview();
              }
              this.state.savedInvoices = await StorageEngine.getAllInvoices();
              this.renderSavedInvoicesList(document.getElementById('savedSearchInput').value);
              this.showToast('Invoice renamed.', 'success');
            }
          });
        });

        const dupBtn = DOM.el('button', 'btn btn-secondary btn-xs', 'Duplicate');
        dupBtn.type = 'button';
        dupBtn.addEventListener('click', async () => {
          const copy = JSON.parse(JSON.stringify(inv));
          copy.id = generateUUID();
          copy.invoice.number = this.generateNextInvoiceNumber();
          copy.createdAt = new Date().toISOString();
          await StorageEngine.saveInvoice(copy);
          this.state.savedInvoices = await StorageEngine.getAllInvoices();
          this.updateSavedCountBadge();
          this.renderSavedInvoicesList(document.getElementById('savedSearchInput').value);
          this.showToast(`Duplicated as ${copy.invoice.number}`, 'success');
        });

        const delBtn = DOM.el('button', 'btn btn-ghost-danger btn-xs', 'Delete');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          this.openConfirmDialog({
            title: 'Delete Invoice',
            message: `Permanently delete invoice "${inv.invoice?.number || 'Untitled'}" from local browser storage?`,
            okLabel: 'Delete',
            onConfirm: async () => {
              await StorageEngine.deleteInvoice(inv.id);
              this.state.savedInvoices = await StorageEngine.getAllInvoices();
              this.updateSavedCountBadge();
              if (inv.id === this.state.invoice.id) {
                this.state.invoice = createDefaultInvoice(this.generateNextInvoiceNumber(), this.state.invoice.design.template);
                this.syncFormFromState();
                this.renderLineItemsEditor();
                this.updatePreview();
              }
              this.renderSavedInvoicesList(document.getElementById('savedSearchInput').value);
              this.showToast('Invoice deleted.', 'success');
            }
          });
        });

        actions.append(loadBtn, renameBtn, dupBtn, delBtn);
        card.append(meta, actions);
        listEl.appendChild(card);
      });
    },

    /* ---------------- Export Actions ---------------- */
    async handleExport(type) {
      if (this.state.isExporting) return;
      this.state.isExporting = true;

      const pdfBtn = document.getElementById('btnDownloadPdf');
      const jpgBtn = document.getElementById('btnDownloadJpg');
      pdfBtn.disabled = true;
      jpgBtn.disabled = true;

      try {
        const calc = CalculationEngine.calculate(this.state.invoice);
        if (type === 'pdf') {
          this.showToast('Generating multi-page A4 PDF...', 'info');
          await ExportEngine.downloadPDF(this.state.invoice, calc);
          this.showToast('PDF downloaded successfully.', 'success');
        } else {
          this.showToast('Rendering high-resolution A4 JPG...', 'info');
          const count = await ExportEngine.downloadJPG(this.state.invoice, calc);
          this.showToast(
            count > 1 ? `Exported ${count} A4 JPG pages.` : 'JPG downloaded successfully.',
            'success'
          );
        }
      } catch (err) {
        this.showToast(err.message || 'Document export failed.', 'error');
      } finally {
        this.state.isExporting = false;
        pdfBtn.disabled = false;
        jpgBtn.disabled = false;
      }
    },

    /* ---------------- Accessible Custom Dialog & Toasts ---------------- */
    openConfirmDialog({ title, message, promptValue = null, okLabel = 'Confirm', onConfirm }) {
      const modal = document.getElementById('confirmModal');
      document.getElementById('confirmModalTitle').textContent = title;
      document.getElementById('confirmModalMessage').textContent = message;

      const promptWrap = document.getElementById('confirmPromptWrapper');
      const promptInput = document.getElementById('confirmPromptInput');
      if (promptValue !== null) {
        promptWrap.classList.remove('hidden');
        promptInput.value = promptValue;
      } else {
        promptWrap.classList.add('hidden');
      }

      const okBtn = document.getElementById('btnConfirmOk');
      const cancelBtn = document.getElementById('btnConfirmCancel');
      const closeBtn = document.getElementById('btnCloseConfirmModal');
      okBtn.textContent = okLabel;

      const cleanup = () => {
        modal.classList.add('hidden');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        closeBtn.onclick = null;
      };

      okBtn.onclick = async () => {
        const val = promptValue !== null ? promptInput.value : true;
        cleanup();
        if (onConfirm) await onConfirm(val);
      };
      cancelBtn.onclick = cleanup;
      closeBtn.onclick = cleanup;

      modal.classList.remove('hidden');
      if (promptValue !== null) promptInput.focus();
      else okBtn.focus();
    },

    showToast(message, variant = 'info') {
      const container = document.getElementById('toastContainer');
      const toast = DOM.el('div', `toast toast-${variant}`, message);
      container.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.25s ease';
        setTimeout(() => toast.remove(), 260);
      }, 3400);
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    AppController.init();
  });
})();