/**
 * INVOICE STUDIO — Application Engine (Pure Vanilla JavaScript)
 * Architecture:
 *  1. Universal Data Model & Helpers
 *  2. StorageEngine (IndexedDB for invoices/logos + LocalStorage for UI settings)
 *  3. ColorEngine (Canvas dominant PNG color extraction & contrast adaptation)
 *  4. CalculationEngine (Decimal-safe financial calculations, discounts, inclusive/exclusive tax, payment status)
 *  5. DocumentRenderer (Shared empty-field-aware rendering & 3 templates: Classic, Modern, Minimal)
 *  6. ExportEngine (Fixed A4 multi-page PDF, JPG & Print renderer)
 *  7. AppController (State synchronization, debounced autosave, modal & toast managers)
 */

(() => {
  'use strict';

  /* ==========================================================================
     1. UNIVERSAL INVOICE DATA MODEL & UTILITIES
     ========================================================================== */

  const CURRENCY_CONFIG = {
    INR: { locale: 'en-IN', decimals: 2 },
    USD: { locale: 'en-US', decimals: 2 },
    EUR: { locale: 'de-DE', decimals: 2 },
    GBP: { locale: 'en-GB', decimals: 2 },
    AED: { locale: 'en-AE', decimals: 2 },
    CAD: { locale: 'en-CA', decimals: 2 },
    AUD: { locale: 'en-AU', decimals: 2 },
    SGD: { locale: 'en-SG', decimals: 2 },
    JPY: { locale: 'ja-JP', decimals: 0 },
    BDT: { locale: 'en-BD', decimals: 2 },
    NPR: { locale: 'en-NP', decimals: 2 }
  };

  function getLocalISODate(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function generateId(prefix = 'inv') {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `${prefix}_${window.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function createEmptyItem() {
    return {
      id: generateId('item'),
      name: '',
      description: '',
      quantity: 1,
      unit: '',
      unitPrice: 0,
      discount: {
        type: 'percentage', // 'percentage' | 'fixed'
        value: 0
      },
      tax: {
        enabled: false,
        rate: 0,
        label: '',
        category: 'GST'
      }
    };
  }

  function createDefaultInvoice(customNumber = null, defaultTemplate = 'classic') {
    const now = new Date().toISOString();
    const year = new Date().getFullYear();
    return {
      id: generateId('inv'),
      company: {
        name: '',
        logo: null, // Data URL (PNG)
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
        number: customNumber || `INV-${year}-001`,
        type: 'INVOICE',
        issueDate: getLocalISODate(0),
        dueDate: '',
        purchaseOrder: '',
        reference: '',
        deliveryDate: '',
        currency: 'INR'
      },
      items: [createEmptyItem()],
      taxSettings: {
        mode: 'exclusive', // 'exclusive' | 'inclusive'
        roundingStrategy: 'currency-precision',
        taxSummaryEnabled: true
      },
      discount: {
        enabled: false,
        type: 'percentage', // 'percentage' | 'fixed'
        value: 0
      },
      charges: {
        shipping: {
          enabled: false,
          amount: 0,
          taxEnabled: false,
          taxRate: 0
        },
        other: {
          enabled: false,
          label: 'Handling Charge',
          amount: 0,
          taxEnabled: false,
          taxRate: 0
        }
      },
      payment: {
        method: '',
        customMethod: '',
        amountPaid: 0,
        bankName: '',
        accountHolder: '',
        accountNumber: '',
        ifsc: '',
        swift: '',
        upi: '',
        reference: '',
        instructions: ''
      },
      notes: '',
      terms: '',
      footerText: '',
      design: {
        template: defaultTemplate, // 'classic' | 'modern' | 'minimal'
        accentColor: '#2563EB',
        extractedColor: null,
        autoColor: true,
        pageLayout: 'a4-portrait' // 'a4-portrait' | 'a4-landscape' | 'letter-portrait' | 'letter-landscape'
      },
      createdAt: now,
      updatedAt: now
    };
  }

  const PAGE_LAYOUTS = {
    'a4-portrait': {
      key: 'a4-portrait',
      label: 'A4 • 210 × 297 mm',
      format: 'a4',
      orientation: 'portrait',
      cssSize: 'A4 portrait',
      widthMm: 210,
      heightMm: 297,
      widthPx: 794,
      heightPx: 1123,
      paddingCss: '44px 46px 52px'
    },
    'a4-landscape': {
      key: 'a4-landscape',
      label: 'A4 Landscape • 297 × 210 mm',
      format: 'a4',
      orientation: 'landscape',
      cssSize: 'A4 landscape',
      widthMm: 297,
      heightMm: 210,
      widthPx: 1123,
      heightPx: 794,
      paddingCss: '34px 44px 44px'
    },
    'letter-portrait': {
      key: 'letter-portrait',
      label: 'Letter • 8.5 × 11 in',
      format: 'letter',
      orientation: 'portrait',
      cssSize: 'letter portrait',
      widthMm: 215.9,
      heightMm: 279.4,
      widthPx: 816,
      heightPx: 1056,
      paddingCss: '42px 46px 50px'
    },
    'letter-landscape': {
      key: 'letter-landscape',
      label: 'Letter Landscape • 11 × 8.5 in',
      format: 'letter',
      orientation: 'landscape',
      cssSize: 'letter landscape',
      widthMm: 279.4,
      heightMm: 215.9,
      widthPx: 1056,
      heightPx: 816,
      paddingCss: '34px 44px 44px'
    }
  };

  function getPageLayoutSpec(layoutKey) {
    return PAGE_LAYOUTS[layoutKey] || PAGE_LAYOUTS['a4-portrait'];
  }

  /**
   * Safe DOM element helper (prevents XSS by strictly using textContent/attributes)
   */
  const DOM = {
    el(tag, className = '', text = null) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== null && text !== undefined) {
        node.textContent = String(text);
      }
      return node;
    },
    hasText(val) {
      return typeof val === 'string' && val.trim().length > 0;
    },
    sanitizeFilename(name) {
      return String(name || 'Invoice')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'Invoice';
    },
    formatDate(isoStr) {
      if (!DOM.hasText(isoStr)) return '';
      const parts = isoStr.split('-');
      if (parts.length !== 3) return isoStr;
      const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (Number.isNaN(dateObj.getTime())) return isoStr;
      return dateObj.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    }
  };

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
      if (!('indexedDB' in window)) {
        throw new Error('IndexedDB is not supported in this browser.');
      }
      return new Promise((resolve, reject) => {
        const request = window.indexedDB.open(this.DB_NAME, this.DB_VERSION);
        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(this.STORE_INVOICES)) {
            const store = db.createObjectStore(this.STORE_INVOICES, { keyPath: 'id' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        request.onsuccess = (event) => {
          this.db = event.target.result;
          resolve(this.db);
        };
        request.onerror = () => {
          reject(request.error || new Error('Failed to open IndexedDB.'));
        };
      });
    },

    getPrefs() {
      try {
        const raw = window.localStorage.getItem(this.PREFS_KEY);
        return raw ? JSON.parse(raw) : { lastInvoiceId: null, defaultTemplate: 'classic' };
      } catch {
        return { lastInvoiceId: null, defaultTemplate: 'classic' };
      }
    },

    savePrefs(partial) {
      try {
        const current = this.getPrefs();
        window.localStorage.setItem(this.PREFS_KEY, JSON.stringify({ ...current, ...partial }));
      } catch {
        // Ignore LocalStorage quota issues
      }
    },

    async saveInvoice(invoiceObj) {
      if (!this.db) await this.init();
      const record = JSON.parse(JSON.stringify(invoiceObj));
      record.updatedAt = new Date().toISOString();
      if (!record.createdAt) record.createdAt = record.updatedAt;

      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readwrite');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.put(record);
        req.onsuccess = () => resolve(record);
        req.onerror = () => reject(req.error || new Error('Failed to save invoice.'));
      });
    },

    async getInvoiceById(id) {
      if (!id) return null;
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readonly');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },

    async getAllInvoices() {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readonly');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? req.result : [];
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          resolve(list);
        };
        req.onerror = () => reject(req.error);
      });
    },

    async deleteInvoice(id) {
      if (!this.db) await this.init();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction([this.STORE_INVOICES], 'readwrite');
        const store = tx.objectStore(this.STORE_INVOICES);
        const req = store.delete(id);
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error);
      });
    }
  };

  /* ==========================================================================
     3. COLOR ENGINE (Native Canvas Dominant Logo Color & Contrast Adaptation)
     ========================================================================== */

  const ColorEngine = {
    DEFAULT_ACCENT: '#2563EB',

    extractDominantColor(dataUrl) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 96;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));

            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);

            const { data } = ctx.getImageData(0, 0, w, h);
            const buckets = new Map();

            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              const a = data[i + 3];

              // Ignore fully or mostly transparent pixels
              if (a < 90) continue;

              // Skip near-pure white backgrounds
              const brightness = (r * 299 + g * 587 + b * 114) / 1000;
              if (brightness > 245) continue;

              const maxC = Math.max(r, g, b);
              const minC = Math.min(r, g, b);
              const saturation = maxC === 0 ? 0 : (maxC - minC) / maxC;

              // Quantize into 24-step buckets to group similar brand tones
              const qr = Math.round(r / 24) * 24;
              const qg = Math.round(g / 24) * 24;
              const qb = Math.round(b / 24) * 24;
              const key = `${qr},${qg},${qb}`;

              // Weight saturated brand colors higher than neutral grays/blacks
              const alphaWeight = a / 255;
              const satBoost = brightness < 35 ? 0.5 : 1 + saturation * 2.4;
              const weight = alphaWeight * satBoost;

              const entry = buckets.get(key) || { weight: 0, rSum: 0, gSum: 0, bSum: 0, count: 0 };
              entry.weight += weight;
              entry.rSum += r;
              entry.gSum += g;
              entry.bSum += b;
              entry.count += 1;
              buckets.set(key, entry);
            }

            if (buckets.size === 0) {
              resolve(this.DEFAULT_ACCENT);
              return;
            }

            let best = null;
            for (const entry of buckets.values()) {
              if (!best || entry.weight > best.weight) {
                best = entry;
              }
            }

            const avgR = Math.round(best.rSum / best.count);
            const avgG = Math.round(best.gSum / best.count);
            const avgB = Math.round(best.bSum / best.count);
            resolve(this.rgbToHex(avgR, avgG, avgB));
          } catch {
            resolve(this.DEFAULT_ACCENT);
          }
        };
        img.onerror = () => resolve(this.DEFAULT_ACCENT);
        img.src = dataUrl;
      });
    },

    hexToRgb(hex) {
      const clean = String(hex || '').replace('#', '').trim();
      if (clean.length !== 6) return { r: 37, g: 99, b: 235 };
      const num = parseInt(clean, 16);
      if (Number.isNaN(num)) return { r: 37, g: 99, b: 235 };
      return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
      };
    },

    rgbToHex(r, g, b) {
      const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
      return '#' + [clamp(r), clamp(g), clamp(b)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    },

    getLuminance({ r, g, b }) {
      const srgb = [r, g, b].map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
    },

    /**
     * Preserves the original brand accent color for borders/accents while producing
     * a high-contrast text variant when placed on white paper, and crisp foreground
     * text when placed on solid accent fills.
     */
    getPalette(hexColor) {
      const baseHex = /^#[0-9A-Fa-f]{6}$/.test(hexColor || '') ? hexColor.toUpperCase() : this.DEFAULT_ACCENT;
      const rgb = this.hexToRgb(baseHex);
      const lum = this.getLuminance(rgb);

      // Contrast ratio against white (#FFFFFF, lum = 1.0)
      const contrastOnWhite = 1.05 / (lum + 0.05);

      // Darken text variant if the chosen accent is very bright (e.g. yellow/cyan)
      let textRgb = { ...rgb };
      let safety = 0;
      while (1.05 / (this.getLuminance(textRgb) + 0.05) < 4.5 && safety < 14) {
        textRgb.r *= 0.86;
        textRgb.g *= 0.86;
        textRgb.b *= 0.86;
        safety += 1;
      }

      const textHex = contrastOnWhite >= 4.5 ? baseHex : this.rgbToHex(textRgb.r, textRgb.g, textRgb.b);
      const onAccentText = lum > 0.42 ? '#0F172A' : '#FFFFFF';
      const softBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.08)`;
      const borderTint = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.25)`;

      return {
        accent: baseHex,
        accentText: textHex,
        onAccentText,
        softBg,
        borderTint
      };
    }
  };

  /* ==========================================================================
     4. FINANCIAL CALCULATION ENGINE
     ========================================================================== */

  const CalculationEngine = {
    getDecimals(currency) {
      return CURRENCY_CONFIG[currency]?.decimals ?? 2;
    },

    round(value, decimals = 2) {
      if (!Number.isFinite(value)) return 0;
      const factor = Math.pow(10, decimals);
      return Math.round((value + Number.EPSILON) * factor) / factor;
    },

    safeNum(val, fallback = 0) {
      if (val === '' || val === null || val === undefined) return fallback;
      const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
      const n = Number(cleaned);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    },

    formatCurrency(amount, currency = 'INR') {
      const decimals = this.getDecimals(currency);
      const locale = CURRENCY_CONFIG[currency]?.locale || 'en-US';
      const cleanVal = this.round(Number.isFinite(amount) ? amount : 0, decimals);
      try {
        return new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals
        }).format(cleanVal);
      } catch {
        return `${currency} ${cleanVal.toFixed(decimals)}`;
      }
    },

    calculate(invoiceData) {
      const currency = invoiceData.invoice?.currency || 'INR';
      const decimals = this.getDecimals(currency);
      const taxMode = invoiceData.taxSettings?.mode === 'inclusive' ? 'inclusive' : 'exclusive';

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
        const invDiscVal = this.safeNum(invoiceData.discount.value, 0);
        if (invoiceData.discount.type === 'percentage') {
          const clampedPct = Math.min(100, invDiscVal);
          invoiceDiscountTotal = postItemDiscountSubtotal * (clampedPct / 100);
        } else {
          invoiceDiscountTotal = Math.min(postItemDiscountSubtotal, invDiscVal);
        }
      }

      // Pass 3: Item taxes & line totals
      let taxableAmountTotal = 0;
      let itemsTaxTotal = 0;
      const taxSummaryMap = new Map();

      const addTaxBucket = (category, rate, taxable, taxAmt) => {
        if (rate <= 0 || taxAmt <= 0) return;
        const cat = (category || 'Tax').trim();
        const key = `${cat}@${rate}`;
        const existing = taxSummaryMap.get(key) || {
          category: cat,
          rate,
          taxableAmount: 0,
          taxAmount: 0
        };
        existing.taxableAmount += taxable;
        existing.taxAmount += taxAmt;
        taxSummaryMap.set(key, existing);
      };

      computedItems.forEach((ci) => {
        if (invoiceDiscountTotal > 0 && postItemDiscountSubtotal > 0) {
          ci.allocatedInvDiscount = invoiceDiscountTotal * (ci.afterItemDiscount / postItemDiscountSubtotal);
        }
        const netAfterAllDiscounts = Math.max(0, ci.afterItemDiscount - ci.allocatedInvDiscount);

        const taxEnabled = Boolean(ci.raw.tax?.enabled);
        const taxRate = taxEnabled ? Math.min(100, this.safeNum(ci.raw.tax?.rate, 0)) : 0;

        if (taxRate > 0 && netAfterAllDiscounts > 0) {
          if (taxMode === 'inclusive') {
            ci.taxableBase = netAfterAllDiscounts / (1 + taxRate / 100);
            ci.taxAmount = netAfterAllDiscounts - ci.taxableBase;
            ci.lineTotal = netAfterAllDiscounts;
          } else {
            ci.taxableBase = netAfterAllDiscounts;
            ci.taxAmount = ci.taxableBase * (taxRate / 100);
            ci.lineTotal = ci.taxableBase + ci.taxAmount;
          }
          addTaxBucket(ci.raw.tax?.category || 'GST', taxRate, ci.taxableBase, ci.taxAmount);
        } else {
          ci.taxableBase = netAfterAllDiscounts;
          ci.taxAmount = 0;
          ci.lineTotal = netAfterAllDiscounts;
        }

        taxableAmountTotal += ci.taxableBase;
        itemsTaxTotal += ci.taxAmount;
      });

      // Pass 4: Shipping & Additional Charges (taxed only if explicitly configured > 0)
      let shippingAmount = 0;
      let shippingTax = 0;
      if (invoiceData.charges?.shipping?.enabled) {
        shippingAmount = this.safeNum(invoiceData.charges.shipping.amount, 0);
        const shipRate = Math.min(100, this.safeNum(invoiceData.charges.shipping.taxRate, 0));
        if (shippingAmount > 0 && shipRate > 0) {
          if (taxMode === 'inclusive') {
            const base = shippingAmount / (1 + shipRate / 100);
            shippingTax = shippingAmount - base;
            addTaxBucket('Shipping Tax', shipRate, base, shippingTax);
          } else {
            shippingTax = shippingAmount * (shipRate / 100);
            addTaxBucket('Shipping Tax', shipRate, shippingAmount, shippingTax);
          }
        }
      }

      let otherChargeAmount = 0;
      let otherChargeTax = 0;
      const otherChargeLabel = DOM.hasText(invoiceData.charges?.other?.label)
        ? invoiceData.charges.other.label.trim()
        : 'Additional Charge';

      if (invoiceData.charges?.other?.enabled) {
        otherChargeAmount = this.safeNum(invoiceData.charges.other.amount, 0);
        const otherRate = Math.min(100, this.safeNum(invoiceData.charges.other.taxRate, 0));
        if (otherChargeAmount > 0 && otherRate > 0) {
          if (taxMode === 'inclusive') {
            const base = otherChargeAmount / (1 + otherRate / 100);
            otherChargeTax = otherChargeAmount - base;
            addTaxBucket('Charge Tax', otherRate, base, otherChargeTax);
          } else {
            otherChargeTax = otherChargeAmount * (otherRate / 100);
            addTaxBucket('Charge Tax', otherRate, otherChargeAmount, otherChargeTax);
          }
        }
      }

      const totalTax = this.round(itemsTaxTotal + shippingTax + otherChargeTax, decimals);
      const roundedTaxable = this.round(taxableAmountTotal, decimals);
      const roundedShipping = this.round(shippingAmount, decimals);
      const roundedOther = this.round(otherChargeAmount, decimals);

      let grandTotal = 0;
      if (taxMode === 'inclusive') {
        grandTotal = this.round(
          postItemDiscountSubtotal - invoiceDiscountTotal + roundedShipping + roundedOther,
          decimals
        );
      } else {
        grandTotal = this.round(
          roundedTaxable + totalTax + roundedShipping + roundedOther,
          decimals
        );
      }

      // Pass 5: Payment status & Balance Due (never negative)
      const rawPaid = this.safeNum(invoiceData.payment?.amountPaid, 0);
      const amountPaid = this.round(rawPaid, decimals);
      const balanceDue = this.round(Math.max(0, grandTotal - amountPaid), decimals);

      let paymentStatus = 'Unpaid';
      if (grandTotal <= 0 && amountPaid > 0) {
        paymentStatus = 'Paid';
      } else if (amountPaid > 0 && balanceDue <= 0) {
        paymentStatus = 'Paid';
      } else if (amountPaid > 0 && balanceDue > 0) {
        paymentStatus = 'Partially Paid';
      } else {
        paymentStatus = 'Unpaid';
      }

      const taxBreakdown = Array.from(taxSummaryMap.values()).map((entry) => ({
        category: entry.category,
        rate: entry.rate,
        taxableAmount: this.round(entry.taxableAmount, decimals),
        taxAmount: this.round(entry.taxAmount, decimals)
      }));

      return {
        currency,
        decimals,
        taxMode,
        items: computedItems.map((ci) => ({
          ...ci,
          lineGrossRounded: this.round(ci.lineGross, decimals),
          itemDiscountRounded: this.round(ci.itemDiscountAmt, decimals),
          taxableBaseRounded: this.round(ci.taxableBase, decimals),
          taxAmountRounded: this.round(ci.taxAmount, decimals),
          lineTotalRounded: this.round(ci.lineTotal, decimals)
        })),
        grossSubtotal: this.round(grossSubtotal, decimals),
        itemDiscounts: this.round(totalItemDiscounts, decimals),
        invoiceDiscount: this.round(invoiceDiscountTotal, decimals),
        taxableAmount: roundedTaxable,
        taxTotal: totalTax,
        taxBreakdown,
        shippingEnabled: Boolean(invoiceData.charges?.shipping?.enabled),
        shippingAmount: roundedShipping,
        otherChargeEnabled: Boolean(invoiceData.charges?.other?.enabled),
        otherChargeLabel,
        otherChargeAmount: roundedOther,
        grandTotal: Math.max(0, grandTotal),
        amountPaid,
        balanceDue,
        paymentStatus
      };
    }
  };

  /* ==========================================================================
     5. DOCUMENT RENDERER (3 Distinct Templates + Strict Empty-Field Hiding)
     ========================================================================== */

  const DocumentRenderer = {
    hasAnyDiscount(calc) {
      return calc.itemDiscounts > 0;
    },

    hasAnyTax(calc) {
      return calc.items.some((i) => i.raw.tax?.enabled && CalculationEngine.safeNum(i.raw.tax?.rate, 0) > 0);
    },

    formatAddressLines(party) {
      const lines = [];
      if (DOM.hasText(party.address)) lines.push(party.address.trim());
      const cityLine = [party.city, party.state, party.postalCode]
        .filter((s) => DOM.hasText(s))
        .map((s) => s.trim())
        .join(', ');
      if (cityLine) lines.push(cityLine);
      if (DOM.hasText(party.country)) lines.push(party.country.trim());
      return lines;
    },

    buildCompanyBlock(company, palette, options = {}) {
      const wrap = DOM.el('div', 'doc-company-block');

      if (DOM.hasText(company.logo) && !options.hideLogo) {
        const logoBox = DOM.el('div', 'doc-logo-wrap');
        const img = document.createElement('img');
        img.src = company.logo;
        img.alt = company.name || 'Company Logo';
        img.className = 'doc-logo-img';
        logoBox.appendChild(img);
        wrap.appendChild(logoBox);
      }

      if (DOM.hasText(company.name)) {
        const nameEl = DOM.el('div', 'doc-company-name', company.name.trim());
        if (options.colorName) nameEl.style.color = palette.accentText;
        wrap.appendChild(nameEl);
      }

      const details = DOM.el('div', 'doc-party-lines');
      this.formatAddressLines(company).forEach((line) => {
        details.appendChild(DOM.el('div', '', line));
      });

      const contacts = [];
      if (DOM.hasText(company.phone)) contacts.push(`Tel: ${company.phone.trim()}`);
      if (DOM.hasText(company.email)) contacts.push(company.email.trim());
      if (contacts.length > 0) details.appendChild(DOM.el('div', '', contacts.join(' • ')));

      if (DOM.hasText(company.website)) details.appendChild(DOM.el('div', '', company.website.trim()));
      if (DOM.hasText(company.taxNumber)) details.appendChild(DOM.el('div', '', `Tax ID / GSTIN: ${company.taxNumber.trim()}`));
      if (DOM.hasText(company.registrationNumber)) details.appendChild(DOM.el('div', '', `Reg. No: ${company.registrationNumber.trim()}`));
      if (DOM.hasText(company.extra)) details.appendChild(DOM.el('div', '', company.extra.trim()));

      if (details.childNodes.length > 0) wrap.appendChild(details);
      return wrap;
    },

    buildClientBlock(client, palette, labelText = 'Bill To') {
      const hasClientData = [
        client.name, client.company, client.address, client.city,
        client.state, client.postalCode, client.country,
        client.phone, client.email, client.taxNumber, client.extra
      ].some((v) => DOM.hasText(v));

      if (!hasClientData) return null;

      const wrap = DOM.el('div', 'doc-client-block');
      const label = DOM.el('div', 'doc-section-label', labelText);
      label.style.color = palette.accentText;
      wrap.appendChild(label);

      if (DOM.hasText(client.company)) {
        wrap.appendChild(DOM.el('div', 'doc-client-primary', client.company.trim()));
      }
      if (DOM.hasText(client.name)) {
        const cls = DOM.hasText(client.company) ? 'doc-client-secondary' : 'doc-client-primary';
        wrap.appendChild(DOM.el('div', cls, client.name.trim()));
      }

      const details = DOM.el('div', 'doc-party-lines');
      this.formatAddressLines(client).forEach((line) => {
        details.appendChild(DOM.el('div', '', line));
      });
      if (DOM.hasText(client.phone)) details.appendChild(DOM.el('div', '', `Tel: ${client.phone.trim()}`));
      if (DOM.hasText(client.email)) details.appendChild(DOM.el('div', '', client.email.trim()));
      if (DOM.hasText(client.taxNumber)) details.appendChild(DOM.el('div', '', `Tax ID / GSTIN: ${client.taxNumber.trim()}`));
      if (DOM.hasText(client.extra)) details.appendChild(DOM.el('div', '', client.extra.trim()));

      if (details.childNodes.length > 0) wrap.appendChild(details);
      return wrap;
    },

    getMetadataEntries(inv, calc = null) {
      const entries = [];
      if (DOM.hasText(inv.number)) entries.push(['Invoice #', inv.number.trim()]);
      if (DOM.hasText(inv.issueDate)) entries.push(['Issue Date', DOM.formatDate(inv.issueDate)]);
      if (DOM.hasText(inv.dueDate)) entries.push(['Due Date', DOM.formatDate(inv.dueDate)]);
      if (DOM.hasText(inv.purchaseOrder)) entries.push(['PO Number', inv.purchaseOrder.trim()]);
      if (DOM.hasText(inv.reference)) entries.push(['Reference', inv.reference.trim()]);
      if (DOM.hasText(inv.deliveryDate)) entries.push(['Delivery Date', DOM.formatDate(inv.deliveryDate)]);
      if (calc && calc.amountPaid > 0) {
        entries.push(['Status', calc.paymentStatus]);
      }
      return entries;
    },

    buildItemsTable(data, calc, palette, styleMode = 'classic') {
      const showDisc = this.hasAnyDiscount(calc);
      const showTax = this.hasAnyTax(calc);
      const fmt = (v) => CalculationEngine.formatCurrency(v, calc.currency);

      const table = DOM.el('table', `doc-items-table table-${styleMode}`);
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');

      if (styleMode === 'classic') {
        headRow.style.backgroundColor = palette.accent;
        headRow.style.color = palette.onAccentText;
      } else if (styleMode === 'modern') {
        headRow.style.backgroundColor = palette.softBg;
        headRow.style.color = palette.accentText;
      } else {
        headRow.style.borderBottom = `1.5px solid ${palette.accent}`;
        headRow.style.color = palette.accentText;
      }

      const addTh = (text, align = 'left') => {
        const th = DOM.el('th', align === 'right' ? 'num-col' : '', text);
        th.style.textAlign = align;
        headRow.appendChild(th);
      };

      addTh('#', 'left');
      addTh('Item & Description', 'left');
      addTh('Qty', 'right');
      addTh('Rate', 'right');
      if (showDisc) addTh('Discount', 'right');
      if (showTax) addTh('Tax', 'right');
      addTh('Amount', 'right');

      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      calc.items.forEach((ci, idx) => {
        const tr = document.createElement('tr');

        const tdIdx = DOM.el('td', 'idx-col', String(idx + 1));
        tr.appendChild(tdIdx);

        const tdDesc = DOM.el('td', 'desc-col');
        const itemTitle = DOM.hasText(ci.raw.name) ? ci.raw.name.trim() : `Item ${idx + 1}`;
        tdDesc.appendChild(DOM.el('div', 'item-title-cell', itemTitle));
        if (DOM.hasText(ci.raw.description)) {
          tdDesc.appendChild(DOM.el('div', 'item-desc-cell', ci.raw.description.trim()));
        }
        tr.appendChild(tdDesc);

        const qtyText = DOM.hasText(ci.raw.unit) ? `${ci.qty} ${ci.raw.unit.trim()}` : String(ci.qty);
        tr.appendChild(DOM.el('td', 'num-col', qtyText));
        tr.appendChild(DOM.el('td', 'num-col', fmt(ci.price)));

        if (showDisc) {
          let discStr = '—';
          if (ci.itemDiscountRounded > 0) {
            discStr = ci.raw.discount?.type === 'percentage'
              ? `${CalculationEngine.safeNum(ci.raw.discount.value, 0)}% (-${fmt(ci.itemDiscountRounded)})`
              : `-${fmt(ci.itemDiscountRounded)}`;
          }
          tr.appendChild(DOM.el('td', 'num-col', discStr));
        }

        if (showTax) {
          let taxStr = '—';
          if (ci.raw.tax?.enabled && CalculationEngine.safeNum(ci.raw.tax?.rate, 0) > 0) {
            const cat = DOM.hasText(ci.raw.tax.category) ? `${ci.raw.tax.category.trim()} ` : '';
            taxStr = `${cat}${ci.raw.tax.rate}%`;
          }
          tr.appendChild(DOM.el('td', 'num-col', taxStr));
        }

        tr.appendChild(DOM.el('td', 'num-col amt-col', fmt(ci.lineTotalRounded)));
        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      return table;
    },

    buildTotalsSection(data, calc, palette, styleMode = 'classic') {
      const fmt = (v) => CalculationEngine.formatCurrency(v, calc.currency);
      const wrap = DOM.el('div', `doc-totals-box totals-${styleMode}`);

      const addTotalRow = (label, valueText, extraClass = '') => {
        const row = DOM.el('div', `total-row ${extraClass}`.trim());
        row.appendChild(DOM.el('span', 'total-label', label));
        row.appendChild(DOM.el('span', 'total-val', valueText));
        wrap.appendChild(row);
        return row;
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
      if (calc.itemDiscounts > 0 || calc.invoiceDiscount > 0) {
        const afterDiscSubtotal = CalculationEngine.round(
          Math.max(0, calc.grossSubtotal - calc.itemDiscounts - calc.invoiceDiscount),
          calc.decimals
        );
        addTotalRow('Subtotal After Discount', fmt(afterDiscSubtotal));
      }

      if (calc.taxTotal > 0) {
        if (data.taxSettings?.taxSummaryEnabled && calc.taxBreakdown.length > 0) {
          calc.taxBreakdown.forEach((tb) => {
            const lbl = `${tb.category} (${tb.rate}%${calc.taxMode === 'inclusive' ? ' incl.' : ''})`;
            addTotalRow(lbl, fmt(tb.taxAmount), 'tax-sub-row');
          });
        } else {
          addTotalRow(
            calc.taxMode === 'inclusive' ? 'Included Tax' : 'Total Tax',
            fmt(calc.taxTotal)
          );
        }
      }

      if (calc.shippingEnabled && calc.shippingAmount > 0) {
        addTotalRow('Shipping', fmt(calc.shippingAmount));
      }
      if (calc.otherChargeEnabled && calc.otherChargeAmount > 0) {
        addTotalRow(calc.otherChargeLabel, fmt(calc.otherChargeAmount));
      }

      // Grand Total Row
      const grandRow = addTotalRow('Total', fmt(calc.grandTotal), 'grand-total-row');
      if (styleMode === 'classic') {
        grandRow.style.backgroundColor = palette.accent;
        grandRow.style.color = palette.onAccentText;
      } else if (styleMode === 'modern') {
        grandRow.style.backgroundColor = palette.softBg;
        grandRow.style.color = palette.accentText;
        grandRow.style.borderLeft = `3.5px solid ${palette.accent}`;
      } else {
        grandRow.style.borderTop = `1.5px solid ${palette.accent}`;
        grandRow.style.color = palette.accentText;
      }

      // Amount Paid & Balance Due
      if (calc.amountPaid > 0) {
        addTotalRow('Amount Paid', `-${fmt(calc.amountPaid)}`, 'paid-row');
        const dueRow = addTotalRow('Balance Due', fmt(calc.balanceDue), 'balance-due-row');
        dueRow.style.color = calc.balanceDue === 0 ? '#15803D' : palette.accentText;
      } else {
        const dueRow = addTotalRow('Amount Due', fmt(calc.balanceDue), 'balance-due-row');
        dueRow.style.color = palette.accentText;
      }

      return wrap;
    },

    buildPaymentAndNotesBlock(data, calc, palette) {
      const container = DOM.el('div', 'doc-bottom-details');
      const p = data.payment || {};
      const method = DOM.hasText(p.method) ? p.method.trim() : '';
      const resolvedMethod = method === 'Other' && DOM.hasText(p.customMethod)
        ? p.customMethod.trim()
        : method;

      const payEntries = [];
      if (resolvedMethod) payEntries.push(['Payment Method', resolvedMethod]);
      if (calc && calc.amountPaid > 0) {
        payEntries.push(['Payment Status', calc.paymentStatus]);
      }

      // Method-aware prioritization while displaying any non-empty fields
      const showBankFields = !method || method === 'Bank Transfer' || method === 'Other';
      const showUpiField = !method || method === 'UPI' || method === 'Other';

      if (showBankFields) {
        if (DOM.hasText(p.bankName)) payEntries.push(['Bank Name', p.bankName.trim()]);
        if (DOM.hasText(p.accountHolder)) payEntries.push(['Account Holder', p.accountHolder.trim()]);
        if (DOM.hasText(p.accountNumber)) payEntries.push(['Account No.', p.accountNumber.trim()]);
        if (DOM.hasText(p.ifsc)) payEntries.push(['IFSC / Routing', p.ifsc.trim()]);
        if (DOM.hasText(p.swift)) payEntries.push(['SWIFT / BIC', p.swift.trim()]);
      }
      if (showUpiField && DOM.hasText(p.upi)) {
        payEntries.push(['UPI ID', p.upi.trim()]);
      }
      if (DOM.hasText(p.reference)) {
        const refLabel = method === 'Cheque'
          ? 'Cheque No.'
          : method === 'PayPal'
            ? 'PayPal ID'
            : 'Transaction Ref';
        payEntries.push([refLabel, p.reference.trim()]);
      }

      const hasPaymentBlock = payEntries.length > 0 || DOM.hasText(p.instructions);
      if (hasPaymentBlock) {
        const payBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Payment Information');
        heading.style.color = palette.accentText;
        payBox.appendChild(heading);

        if (payEntries.length > 0) {
          const grid = DOM.el('div', 'doc-payment-grid');
          payEntries.forEach(([k, v]) => {
            const row = DOM.el('div', 'payment-item');
            row.appendChild(DOM.el('span', 'payment-k', `${k}: `));
            row.appendChild(DOM.el('span', 'payment-v', v));
            grid.appendChild(row);
          });
          payBox.appendChild(grid);
        }

        if (DOM.hasText(p.instructions)) {
          payBox.appendChild(DOM.el('div', 'doc-body-text multiline-text mt-1', p.instructions.trim()));
        }
        container.appendChild(payBox);
      }

      if (DOM.hasText(data.notes)) {
        const notesBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Notes');
        heading.style.color = palette.accentText;
        notesBox.appendChild(heading);
        notesBox.appendChild(DOM.el('div', 'doc-body-text multiline-text', data.notes.trim()));
        container.appendChild(notesBox);
      }

      if (DOM.hasText(data.terms)) {
        const termsBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Terms & Conditions');
        heading.style.color = palette.accentText;
        termsBox.appendChild(heading);
        termsBox.appendChild(DOM.el('div', 'doc-body-text multiline-text', data.terms.trim()));
        container.appendChild(termsBox);
      }

      return container.childNodes.length > 0 ? container : null;
    },

    buildBottomSectionBlocks(data, calc, palette) {
      const blocks = [];
      const p = data.payment || {};
      const method = DOM.hasText(p.method) ? p.method.trim() : '';
      const resolvedMethod = method === 'Other' && DOM.hasText(p.customMethod)
        ? p.customMethod.trim()
        : method;

      const payEntries = [];
      if (resolvedMethod) payEntries.push(['Payment Method', resolvedMethod]);
      if (calc && calc.amountPaid > 0) {
        payEntries.push(['Payment Status', calc.paymentStatus]);
      }

      const showBankFields = !method || method === 'Bank Transfer' || method === 'Other';
      const showUpiField = !method || method === 'UPI' || method === 'Other';

      if (showBankFields) {
        if (DOM.hasText(p.bankName)) payEntries.push(['Bank Name', p.bankName.trim()]);
        if (DOM.hasText(p.accountHolder)) payEntries.push(['Account Holder', p.accountHolder.trim()]);
        if (DOM.hasText(p.accountNumber)) payEntries.push(['Account No.', p.accountNumber.trim()]);
        if (DOM.hasText(p.ifsc)) payEntries.push(['IFSC / Routing', p.ifsc.trim()]);
        if (DOM.hasText(p.swift)) payEntries.push(['SWIFT / BIC', p.swift.trim()]);
      }
      if (showUpiField && DOM.hasText(p.upi)) {
        payEntries.push(['UPI ID', p.upi.trim()]);
      }
      if (DOM.hasText(p.reference)) {
        const refLabel = method === 'Cheque'
          ? 'Cheque No.'
          : method === 'PayPal'
            ? 'PayPal ID'
            : 'Transaction Ref';
        payEntries.push([refLabel, p.reference.trim()]);
      }

      if (payEntries.length > 0 || DOM.hasText(p.instructions)) {
        const payBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Payment Information');
        heading.style.color = palette.accentText;
        payBox.appendChild(heading);

        if (payEntries.length > 0) {
          const grid = DOM.el('div', 'doc-payment-grid');
          payEntries.forEach(([k, v]) => {
            const row = DOM.el('div', 'payment-item');
            row.appendChild(DOM.el('span', 'payment-k', `${k}: `));
            row.appendChild(DOM.el('span', 'payment-v', v));
            grid.appendChild(row);
          });
          payBox.appendChild(grid);
        }

        if (DOM.hasText(p.instructions)) {
          payBox.appendChild(DOM.el('div', 'doc-body-text multiline-text mt-1', p.instructions.trim()));
        }
        blocks.push(payBox);
      }

      if (DOM.hasText(data.notes)) {
        const notesBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Notes');
        heading.style.color = palette.accentText;
        notesBox.appendChild(heading);
        notesBox.appendChild(DOM.el('div', 'doc-body-text multiline-text', data.notes.trim()));
        blocks.push(notesBox);
      }

      if (DOM.hasText(data.terms)) {
        const termsBox = DOM.el('div', 'doc-info-section');
        const heading = DOM.el('div', 'doc-section-label', 'Terms & Conditions');
        heading.style.color = palette.accentText;
        termsBox.appendChild(heading);
        termsBox.appendChild(DOM.el('div', 'doc-body-text multiline-text', data.terms.trim()));
        blocks.push(termsBox);
      }

      return blocks;
    },

    buildFooter(data, pageNum = 1, totalPages = 1) {
      const hasCustomFooter = DOM.hasText(data.footerText);
      const showPageNumbers = totalPages > 1;
      if (!hasCustomFooter && !showPageNumbers) return null;

      const footer = DOM.el('div', 'doc-footer');
      footer.appendChild(DOM.el('span', 'doc-footer-note', hasCustomFooter ? data.footerText.trim() : ''));
      if (showPageNumbers) {
        footer.appendChild(DOM.el('span', 'doc-page-num', `Page ${pageNum} of ${totalPages}`));
      }
      return footer;
    },

    /**
     * Renders a single full invoice flow (used for live preview & print)
     */
    renderFullDocument(data, calc) {
      const tpl = ['classic', 'modern', 'minimal'].includes(data.design?.template)
        ? data.design.template
        : 'classic';
      const layout = getPageLayoutSpec(data.design?.pageLayout);
      const palette = ColorEngine.getPalette(data.design?.accentColor);
      const docTitle = DOM.hasText(data.invoice?.type) ? data.invoice.type.trim() : 'INVOICE';

      const sheet = DOM.el('article', `a4-sheet template-${tpl}`);
      sheet.style.width = `${layout.widthPx}px`;
      sheet.style.minHeight = `${layout.heightPx}px`;
      sheet.style.padding = layout.paddingCss;
      sheet.style.setProperty('--doc-accent', palette.accent);
      sheet.style.setProperty('--doc-accent-text', palette.accentText);
      sheet.style.setProperty('--doc-on-accent', palette.onAccentText);
      sheet.style.setProperty('--doc-soft-bg', palette.softBg);
      sheet.style.setProperty('--doc-border-tint', palette.borderTint);

      if (tpl === 'modern') {
        const topBand = DOM.el('div', 'modern-top-accent-bar');
        topBand.style.backgroundColor = palette.accent;
        sheet.appendChild(topBand);
      }

      // Header Section
      const header = DOM.el('header', `doc-header header-${tpl}`);
      const companyBlock = this.buildCompanyBlock(data.company, palette, { colorName: tpl === 'classic' });

      const titleMetaCol = DOM.el('div', 'doc-title-meta-col');
      const titleEl = DOM.el('div', 'doc-main-title', docTitle);
      if (tpl !== 'minimal') titleEl.style.color = palette.accentText;
      titleMetaCol.appendChild(titleEl);

      const metaEntries = this.getMetadataEntries(data.invoice, calc);
      if (metaEntries.length > 0) {
        const metaTable = DOM.el('div', 'doc-meta-list');
        metaEntries.forEach(([k, v]) => {
          const row = DOM.el('div', 'doc-meta-row');
          row.appendChild(DOM.el('span', 'meta-k', k));
          row.appendChild(DOM.el('span', 'meta-v', v));
          metaTable.appendChild(row);
        });
        titleMetaCol.appendChild(metaTable);
      }

      header.append(companyBlock, titleMetaCol);
      sheet.appendChild(header);

      if (tpl === 'minimal') {
        const hr = DOM.el('div', 'minimal-divider');
        hr.style.backgroundColor = palette.borderTint;
        sheet.appendChild(hr);
      }

      // Client Section
      const clientBlock = this.buildClientBlock(data.client, palette, 'Bill To');
      if (clientBlock) {
        const partyBand = DOM.el('section', `doc-party-band band-${tpl}`);
        if (tpl === 'modern') {
          partyBand.style.backgroundColor = palette.softBg;
          partyBand.style.borderLeft = `3px solid ${palette.accent}`;
        }
        partyBand.appendChild(clientBlock);
        sheet.appendChild(partyBand);
      }

      // Items Table
      const itemsWrap = DOM.el('section', 'doc-items-section');
      itemsWrap.appendChild(this.buildItemsTable(data, calc, palette, tpl));
      sheet.appendChild(itemsWrap);

      // Lower Section: Bottom Details (Left) + Totals (Right)
      const summarySplit = DOM.el('section', 'doc-summary-split');
      const leftCol = this.buildPaymentAndNotesBlock(data, calc, palette) || DOM.el('div', 'doc-bottom-empty');
      const rightCol = this.buildTotalsSection(data, calc, palette, tpl);
      summarySplit.append(leftCol, rightCol);
      sheet.appendChild(summarySplit);

      // Footer
      const footer = this.buildFooter(data, 1, 1);
      if (footer) sheet.appendChild(footer);

      return sheet;
    },

    /**
     * True Height-Measured Multi-Page Paginator for Export (PDF & JPG).
     * Measures real unconstrained DOM flow height against the chosen page size
     * (A4 / Letter, Portrait / Landscape) so maximum rows pack cleanly per page
     * without clipping, row splitting, or unnecessary blank pages.
     */
    renderPaginatedExportSheets(data, calc, sandboxEl) {
      sandboxEl.innerHTML = '';
      const tpl = ['classic', 'modern', 'minimal'].includes(data.design?.template)
        ? data.design.template
        : 'classic';
      const layout = getPageLayoutSpec(data.design?.pageLayout);
      const palette = ColorEngine.getPalette(data.design?.accentColor);
      const docTitle = DOM.hasText(data.invoice?.type) ? data.invoice.type.trim() : 'INVOICE';

      sandboxEl.style.width = `${layout.widthPx}px`;
      const PAGE_HEIGHT_PX = layout.heightPx;
      const RESERVED_FOOTER_PX = 40;
      const MAX_CONTENT_BOTTOM_PX = PAGE_HEIGHT_PX - RESERVED_FOOTER_PX;

      const exceedsPageHeight = (sheetEl) => {
        // Measure the true bottom of the last child relative to the sheet's top
        const sheetRect = sheetEl.getBoundingClientRect();
        const lastChild = sheetEl.lastElementChild;
        if (!lastChild) return false;
        const lastRect = lastChild.getBoundingClientRect();
        const usedHeight = Math.ceil(lastRect.bottom - sheetRect.top);
        return usedHeight > MAX_CONTENT_BOTTOM_PX || sheetEl.scrollHeight > MAX_CONTENT_BOTTOM_PX;
      };

      const createSheetFrame = (isFirstPage) => {
        const sheet = DOM.el('article', `a4-sheet export-sheet measuring template-${tpl}`);
        sheet.style.width = `${layout.widthPx}px`;
        sheet.style.padding = layout.paddingCss;
        sheet.style.setProperty('--doc-accent', palette.accent);
        sheet.style.setProperty('--doc-accent-text', palette.accentText);
        sheet.style.setProperty('--doc-on-accent', palette.onAccentText);
        sheet.style.setProperty('--doc-soft-bg', palette.softBg);
        sheet.style.setProperty('--doc-border-tint', palette.borderTint);

        if (tpl === 'modern') {
          const topBand = DOM.el('div', 'modern-top-accent-bar');
          topBand.style.backgroundColor = palette.accent;
          sheet.appendChild(topBand);
        }

        if (isFirstPage) {
          const header = DOM.el('header', `doc-header header-${tpl}`);
          const companyBlock = this.buildCompanyBlock(data.company, palette, { colorName: tpl === 'classic' });
          const titleMetaCol = DOM.el('div', 'doc-title-meta-col');
          const titleEl = DOM.el('div', 'doc-main-title', docTitle);
          if (tpl !== 'minimal') titleEl.style.color = palette.accentText;
          titleMetaCol.appendChild(titleEl);

          const metaEntries = this.getMetadataEntries(data.invoice, calc);
          if (metaEntries.length > 0) {
            const metaTable = DOM.el('div', 'doc-meta-list');
            metaEntries.forEach(([k, v]) => {
              const row = DOM.el('div', 'doc-meta-row');
              row.appendChild(DOM.el('span', 'meta-k', k));
              row.appendChild(DOM.el('span', 'meta-v', v));
              metaTable.appendChild(row);
            });
            titleMetaCol.appendChild(metaTable);
          }
          header.append(companyBlock, titleMetaCol);
          sheet.appendChild(header);

          if (tpl === 'minimal') {
            const hr = DOM.el('div', 'minimal-divider');
            hr.style.backgroundColor = palette.borderTint;
            sheet.appendChild(hr);
          }

          const clientBlock = this.buildClientBlock(data.client, palette, 'Bill To');
          if (clientBlock) {
            const partyBand = DOM.el('section', `doc-party-band band-${tpl}`);
            if (tpl === 'modern') {
              partyBand.style.backgroundColor = palette.softBg;
              partyBand.style.borderLeft = `3px solid ${palette.accent}`;
            }
            partyBand.appendChild(clientBlock);
            sheet.appendChild(partyBand);
          }
        } else {
          const contHeader = DOM.el('div', 'doc-continuation-header');
          const leftLabel = DOM.el(
            'span',
            'cont-company',
            DOM.hasText(data.company?.name) ? data.company.name.trim() : docTitle
          );
          const rightLabel = DOM.el(
            'span',
            'cont-meta',
            DOM.hasText(data.invoice?.number) ? `${docTitle} • ${data.invoice.number.trim()}` : docTitle
          );
          contHeader.append(leftLabel, rightLabel);
          sheet.appendChild(contHeader);
        }

        sandboxEl.appendChild(sheet);
        return sheet;
      };

      const cloneEmptyTableShell = (fullTable) => {
        const tbl = fullTable.cloneNode(false);
        const thead = fullTable.querySelector('thead').cloneNode(true);
        const tbody = document.createElement('tbody');
        tbl.append(thead, tbody);
        return { tbl, tbody };
      };

      // Build full table once to extract exact row nodes
      const masterTable = this.buildItemsTable(data, calc, palette, tpl);
      const allRows = Array.from(masterTable.querySelectorAll('tbody tr'));

      const pages = [];
      let currentSheet = createSheetFrame(true);
      pages.push(currentSheet);

      let currentItemsWrap = DOM.el('section', 'doc-items-section');
      let { tbl: currentTable, tbody: currentTbody } = cloneEmptyTableShell(masterTable);
      currentItemsWrap.appendChild(currentTable);
      currentSheet.appendChild(currentItemsWrap);

      allRows.forEach((rowNode) => {
        currentTbody.appendChild(rowNode);
        // Only break to a new page if there is already at least 1 row on the current page and adding this row exceeds available space
        if (currentTbody.children.length > 1 && exceedsPageHeight(currentSheet)) {
          currentTbody.removeChild(rowNode);
          currentSheet = createSheetFrame(false);
          pages.push(currentSheet);

          currentItemsWrap = DOM.el('section', 'doc-items-section');
          const nextShell = cloneEmptyTableShell(masterTable);
          currentTable = nextShell.tbl;
          currentTbody = nextShell.tbody;
          currentItemsWrap.appendChild(currentTable);
          currentSheet.appendChild(currentItemsWrap);
          currentTbody.appendChild(rowNode);
        }
      });

      // Totals & Bottom Sections (Payment, Notes, Terms)
      const totalsBlock = this.buildTotalsSection(data, calc, palette, tpl);
      const bottomBlocks = this.buildBottomSectionBlocks(data, calc, palette);
      const combinedLeft = DOM.el('div', 'doc-bottom-details');
      bottomBlocks.forEach((b) => combinedLeft.appendChild(b));

      const summarySplit = DOM.el('section', 'doc-summary-split');
      summarySplit.append(
        bottomBlocks.length > 0 ? combinedLeft : DOM.el('div', 'doc-bottom-empty'),
        totalsBlock
      );
      currentSheet.appendChild(summarySplit);

      if (exceedsPageHeight(currentSheet)) {
        currentSheet.removeChild(summarySplit);

        // Try fitting Totals alone on the current page first
        const soloTotalsWrap = DOM.el('section', 'doc-summary-split');
        soloTotalsWrap.append(DOM.el('div', 'doc-bottom-empty'), totalsBlock);
        currentSheet.appendChild(soloTotalsWrap);

        if (exceedsPageHeight(currentSheet)) {
          // Totals did not fit -> move entire summarySplit onto a new page
          currentSheet.removeChild(soloTotalsWrap);
          currentSheet = createSheetFrame(false);
          pages.push(currentSheet);

          if (bottomBlocks.length > 0) {
            const freshSplit = DOM.el('section', 'doc-summary-split');
            const freshLeft = DOM.el('div', 'doc-bottom-details');
            freshSplit.append(freshLeft, totalsBlock);
            currentSheet.appendChild(freshSplit);

            // Pack bottom blocks incrementally so long notes/terms flow naturally
            bottomBlocks.forEach((blk) => {
              freshLeft.appendChild(blk);
              if (exceedsPageHeight(currentSheet)) {
                freshLeft.removeChild(blk);
                currentSheet = createSheetFrame(false);
                pages.push(currentSheet);
                const overflowCol = DOM.el('div', 'doc-bottom-details');
                overflowCol.appendChild(blk);
                currentSheet.appendChild(overflowCol);
              }
            });
          } else {
            const freshSplit = DOM.el('section', 'doc-summary-split');
            freshSplit.append(DOM.el('div', 'doc-bottom-empty'), totalsBlock);
            currentSheet.appendChild(freshSplit);
          }
        } else if (bottomBlocks.length > 0) {
          // Totals stayed on current page; flow Payment / Notes / Terms cleanly onto next page(s)
          currentSheet = createSheetFrame(false);
          pages.push(currentSheet);
          let overflowCol = DOM.el('div', 'doc-bottom-details');
          currentSheet.appendChild(overflowCol);

          bottomBlocks.forEach((blk) => {
            overflowCol.appendChild(blk);
            if (overflowCol.children.length > 1 && exceedsPageHeight(currentSheet)) {
              overflowCol.removeChild(blk);
              currentSheet = createSheetFrame(false);
              pages.push(currentSheet);
              overflowCol = DOM.el('div', 'doc-bottom-details');
              overflowCol.appendChild(blk);
              currentSheet.appendChild(overflowCol);
            }
          });
        }
      }

      // Finalize exact fixed page dimensions & footers with accurate "Page X of Y"
      const totalPages = pages.length;
      pages.forEach((sheet, idx) => {
        sheet.classList.remove('measuring');
        sheet.style.width = `${layout.widthPx}px`;
        sheet.style.height = `${layout.heightPx}px`;
        sheet.style.minHeight = `${layout.heightPx}px`;
        sheet.style.maxHeight = `${layout.heightPx}px`;

        const footer = this.buildFooter(data, idx + 1, totalPages);
        if (footer) sheet.appendChild(footer);
      });

      return { pages, layout };
    }
  };

  /* ==========================================================================
     6. DEDICATED EXPORT ENGINE (PDF, JPG & PRINT)
     ========================================================================== */

  const ExportEngine = {
    async waitForAssets(container) {
      if (document.fonts && document.fonts.ready) {
        try {
          await document.fonts.ready;
        } catch {
          // Ignore font readiness rejection
        }
      }
      const images = Array.from(container.querySelectorAll('img'));
      await Promise.all(
        images.map(
          (img) =>
            new Promise((resolve) => {
              if (img.complete) return resolve();
              img.onload = () => resolve();
              img.onerror = () => resolve();
            })
        )
      );
    },

    async exportPDF(invoiceData, calc, notify) {
      if (typeof window.html2canvas !== 'function' || !window.jspdf?.jsPDF) {
        notify(
          'PDF export library is unavailable offline. Use the Print button and choose "Save as PDF".',
          'warning'
        );
        return;
      }

      const sandbox = document.getElementById('exportSandbox');
      try {
        const { pages, layout } = DocumentRenderer.renderPaginatedExportSheets(invoiceData, calc, sandbox);
        await this.waitForAssets(sandbox);

        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({
          orientation: layout.orientation,
          unit: 'mm',
          format: layout.format,
          compress: true
        });

        for (let i = 0; i < pages.length; i += 1) {
          const canvas = await window.html2canvas(pages[i], {
            scale: 2,
            useCORS: true,
            backgroundColor: '#FFFFFF',
            logging: false,
            width: layout.widthPx,
            height: layout.heightPx
          });
          const imgData = canvas.toDataURL('image/jpeg', 0.96);
          if (i > 0) pdf.addPage(layout.format, layout.orientation);
          pdf.addImage(imgData, 'JPEG', 0, 0, layout.widthMm, layout.heightMm, undefined, 'FAST');
        }

        const safeNum = DOM.sanitizeFilename(invoiceData.invoice?.number || 'Draft');
        pdf.save(`Invoice-${safeNum}.pdf`);
        notify(`Downloaded Invoice-${safeNum}.pdf (${pages.length} page${pages.length > 1 ? 's' : ''})`, 'success');
      } catch (err) {
        notify(`PDF export failed: ${err.message || 'Rendering error'}`, 'error');
      } finally {
        sandbox.innerHTML = '';
      }
    },

    async exportJPG(invoiceData, calc, notify) {
      if (typeof window.html2canvas !== 'function') {
        notify('JPG export library is unavailable offline. Please check internet connection or use Print.', 'warning');
        return;
      }

      const sandbox = document.getElementById('exportSandbox');
      try {
        const { pages, layout } = DocumentRenderer.renderPaginatedExportSheets(invoiceData, calc, sandbox);
        await this.waitForAssets(sandbox);

        const safeNum = DOM.sanitizeFilename(invoiceData.invoice?.number || 'Draft');
        const total = pages.length;

        for (let i = 0; i < total; i += 1) {
          const canvas = await window.html2canvas(pages[i], {
            scale: 2.2,
            useCORS: true,
            backgroundColor: '#FFFFFF',
            logging: false,
            width: layout.widthPx,
            height: layout.heightPx
          });

          const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
          const link = document.createElement('a');
          link.href = dataUrl;
          link.download = total > 1
            ? `Invoice-${safeNum}-Page-${i + 1}.jpg`
            : `Invoice-${safeNum}.jpg`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);

          if (total > 1 && i < total - 1) {
            await new Promise((r) => setTimeout(r, 320));
          }
        }

        notify(
          total > 1
            ? `Exported ${total} ${layout.format.toUpperCase()} JPG pages for Invoice-${safeNum}.`
            : `Downloaded Invoice-${safeNum}.jpg`,
          'success'
        );
      } catch (err) {
        notify(`JPG export failed: ${err.message || 'Rendering error'}`, 'error');
      } finally {
        sandbox.innerHTML = '';
      }
    },

    syncPrintPageRule(layoutKey) {
      const layout = getPageLayoutSpec(layoutKey);
      let styleEl = document.getElementById('dynamicPrintPageStyle');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'dynamicPrintPageStyle';
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = `@media print { @page { size: ${layout.cssSize}; margin: 0; } }`;
    }
  };

  /* ==========================================================================
     7. APPLICATION CONTROLLER (State, Events, Autosave & Modals)
     ========================================================================== */

  const AppController = {
    state: {
      invoice: createDefaultInvoice(),
      savedInvoices: [],
      zoom: 1,
      autoFit: true,
      autosaveTimer: null,
      isExporting: false,
      userHasEdited: false
    },

    normalizeInvoiceSchema(raw) {
      const base = createDefaultInvoice(
        raw?.invoice?.number || 'INV-2026-001',
        raw?.design?.template || 'classic'
      );
      if (!raw || typeof raw !== 'object') return base;

      return {
        ...base,
        ...raw,
        company: { ...base.company, ...(raw.company || {}) },
        client: { ...base.client, ...(raw.client || {}) },
        invoice: { ...base.invoice, ...(raw.invoice || {}) },
        taxSettings: { ...base.taxSettings, ...(raw.taxSettings || {}) },
        discount: { ...base.discount, ...(raw.discount || {}) },
        charges: {
          shipping: { ...base.charges.shipping, ...(raw.charges?.shipping || {}) },
          other: { ...base.charges.other, ...(raw.charges?.other || {}) }
        },
        payment: { ...base.payment, ...(raw.payment || {}) },
        design: { ...base.design, ...(raw.design || {}) },
        items: Array.isArray(raw.items) && raw.items.length > 0
          ? raw.items.map((it) => ({
              ...createEmptyItem(),
              ...it,
              discount: { type: 'percentage', value: 0, ...(it.discount || {}) },
              tax: { enabled: false, rate: 0, label: '', category: 'GST', ...(it.tax || {}) }
            }))
          : [createEmptyItem()]
      };
    },

    async init() {
      this.bindStaticEvents();
      this.syncFormFromState();
      this.renderLineItemsEditor();
      this.updatePreview();
      this.setupResponsiveZoom();

      try {
        await StorageEngine.init();
        const prefs = StorageEngine.getPrefs();
        this.state.savedInvoices = await StorageEngine.getAllInvoices();
        this.updateSavedCountBadge();

        // Only hydrate from storage if the user hasn't already begun typing
        if (!this.state.userHasEdited) {
          if (prefs.lastInvoiceId) {
            const existing = await StorageEngine.getInvoiceById(prefs.lastInvoiceId);
            if (existing && !this.state.userHasEdited) {
              this.state.invoice = this.normalizeInvoiceSchema(existing);
            } else if (!this.state.userHasEdited) {
              this.state.invoice = createDefaultInvoice(this.generateNextInvoiceNumber(), prefs.defaultTemplate || 'classic');
            }
          } else {
            this.state.invoice = createDefaultInvoice(this.generateNextInvoiceNumber(), prefs.defaultTemplate || 'classic');
          }

          this.syncFormFromState();
          this.renderLineItemsEditor();
          this.updatePreview();
        }
        this.checkDuplicateInvoiceNumber();
      } catch (err) {
        this.setSaveStatus('error', 'Storage unavailable');
        this.showToast('Browser storage restricted. Invoices can still be created and exported.', 'warning');
      }
    },

    generateNextInvoiceNumber() {
      const year = new Date().getFullYear();
      const prefix = `INV-${year}-`;
      let maxSeq = 0;
      this.state.savedInvoices.forEach((inv) => {
        const num = String(inv.invoice?.number || '');
        if (num.startsWith(prefix)) {
          const tail = parseInt(num.slice(prefix.length), 10);
          if (!Number.isNaN(tail) && tail > maxSeq) maxSeq = tail;
        }
      });
      return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
    },

    setNestedValue(obj, path, value) {
      const keys = path.split('.');
      let target = obj;
      for (let i = 0; i < keys.length - 1; i += 1) {
        if (!target[keys[i]] || typeof target[keys[i]] !== 'object') {
          target[keys[i]] = {};
        }
        target = target[keys[i]];
      }
      target[keys[keys.length - 1]] = value;
    },

    getNestedValue(obj, path) {
      return path.split('.').reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : ''), obj);
    },

    /* ---------------- Event Bindings ---------------- */
    bindStaticEvents() {
      // Bound form fields via data-path
      document.querySelectorAll('[data-path]').forEach((el) => {
        const handler = (e) => {
          this.state.userHasEdited = true;
          const path = e.target.getAttribute('data-path');
          let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
          if (e.target.type === 'number') {
            const cleaned = String(e.target.value).replace(/,/g, '').trim();
            const parsed = parseFloat(cleaned);
            val = cleaned === '' || !Number.isFinite(parsed) ? 0 : Math.max(0, parsed);
          }
          this.setNestedValue(this.state.invoice, path, val);

          if (path === 'discount.enabled') {
            document.getElementById('invDiscountFields').classList.toggle('hidden', !val);
          } else if (path === 'charges.shipping.enabled') {
            document.getElementById('shippingFields').classList.toggle('hidden', !val);
          } else if (path === 'charges.other.enabled') {
            document.getElementById('otherChargeFields').classList.toggle('hidden', !val);
          } else if (path === 'payment.method') {
            this.updatePaymentMethodFieldsUI();
          } else if (path === 'invoice.number') {
            this.checkDuplicateInvoiceNumber();
          } else if (path === 'invoice.currency') {
            this.renderLineItemsEditor();
          } else if (path === 'design.pageLayout') {
            ExportEngine.syncPrintPageRule(val);
            if (this.state.autoFit) {
              requestAnimationFrame(() => this.fitPreviewToViewport());
            }
          }

          this.updatePreview();
          this.scheduleAutosave();
        };
        el.addEventListener('input', handler);
        el.addEventListener('change', handler);
      });

      // Template Switching (Strictly preserves all data & calculations)
      document.querySelectorAll('.template-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tpl = btn.getAttribute('data-template');
          this.state.invoice.design.template = tpl;
          StorageEngine.savePrefs({ defaultTemplate: tpl });
          this.syncTemplateUI();
          this.updatePreview();
          this.scheduleAutosave();
        });
      });

      // PNG Logo Upload
      const dropzone = document.getElementById('logoDropzone');
      const fileInput = document.getElementById('logoFileInput');
      const btnUpload = document.getElementById('btnUploadLogo');
      const btnRemove = document.getElementById('btnRemoveLogo');

      const triggerPicker = () => fileInput.click();
      btnUpload.addEventListener('click', triggerPicker);
      dropzone.addEventListener('click', (e) => {
        if (e.target !== fileInput) triggerPicker();
      });
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          triggerPicker();
        }
      });

      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '#2563EB';
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.style.borderColor = '';
      });
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '';
        const file = e.dataTransfer?.files?.[0];
        if (file) this.handleLogoFile(file);
      });

      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) this.handleLogoFile(file);
        fileInput.value = '';
      });

      btnRemove.addEventListener('click', () => {
        this.state.invoice.company.logo = null;
        this.state.invoice.design.extractedColor = null;
        if (this.state.invoice.design.autoColor) {
          this.state.invoice.design.accentColor = ColorEngine.DEFAULT_ACCENT;
        }
        this.syncBrandingUI();
        this.updatePreview();
        this.scheduleAutosave();
        this.showToast('Logo removed.', 'info');
      });

      // Accent Color Picker & Auto Reset
      const colorPicker = document.getElementById('accentColorPicker');
      colorPicker.addEventListener('input', (e) => {
        this.state.invoice.design.accentColor = e.target.value.toUpperCase();
        this.state.invoice.design.autoColor = false;
        this.syncBrandingUI();
        this.updatePreview();
        this.scheduleAutosave();
      });

      document.getElementById('btnResetAutoColor').addEventListener('click', () => {
        this.state.invoice.design.autoColor = true;
        this.state.invoice.design.accentColor =
          this.state.invoice.design.extractedColor || ColorEngine.DEFAULT_ACCENT;
        this.syncBrandingUI();
        this.updatePreview();
        this.scheduleAutosave();
        this.showToast('Accent color reset to automatic mode.', 'info');
      });

      // Add Line Item
      document.getElementById('btnAddItem').addEventListener('click', () => {
        this.state.invoice.items.push(createEmptyItem());
        this.renderLineItemsEditor();
        this.updatePreview();
        this.scheduleAutosave();
      });

      // Top Navigation Actions
      document.getElementById('btnNewInvoice').addEventListener('click', () => this.handleNewInvoice());
      document.getElementById('btnModalNewInvoice').addEventListener('click', () => {
        this.closeSavedModal();
        this.handleNewInvoice();
      });

      document.getElementById('btnSavedInvoices').addEventListener('click', () => this.openSavedModal());
      document.getElementById('btnCloseSavedModal').addEventListener('click', () => this.closeSavedModal());
      document.getElementById('savedSearchInput').addEventListener('input', (e) => {
        this.renderSavedInvoicesList(e.target.value);
      });

      document.getElementById('btnPrint').addEventListener('click', () => {
        ExportEngine.syncPrintPageRule(this.state.invoice.design?.pageLayout);
        window.print();
      });

      document.getElementById('btnDownloadPdf').addEventListener('click', async () => {
        if (this.state.isExporting) return;
        this.state.isExporting = true;
        const btn = document.getElementById('btnDownloadPdf');
        btn.disabled = true;
        try {
          const calc = CalculationEngine.calculate(this.state.invoice);
          await ExportEngine.exportPDF(this.state.invoice, calc, (m, t) => this.showToast(m, t));
        } finally {
          this.state.isExporting = false;
          btn.disabled = false;
        }
      });

      document.getElementById('btnDownloadJpg').addEventListener('click', async () => {
        if (this.state.isExporting) return;
        this.state.isExporting = true;
        const btn = document.getElementById('btnDownloadJpg');
        btn.disabled = true;
        try {
          const calc = CalculationEngine.calculate(this.state.invoice);
          await ExportEngine.exportJPG(this.state.invoice, calc, (m, t) => this.showToast(m, t));
        } finally {
          this.state.isExporting = false;
          btn.disabled = false;
        }
      });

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
          if (view === 'preview') {
            this.state.autoFit = true;
            requestAnimationFrame(() => this.fitPreviewToViewport());
          }
        });
      });

      // Zoom Controls
      document.getElementById('btnZoomIn').addEventListener('click', () => {
        this.state.autoFit = false;
        this.setZoom(Math.min(1.5, +(this.state.zoom + 0.1).toFixed(2)));
      });
      document.getElementById('btnZoomOut').addEventListener('click', () => {
        this.state.autoFit = false;
        this.setZoom(Math.max(0.35, +(this.state.zoom - 0.1).toFixed(2)));
      });
      document.getElementById('btnZoomFit').addEventListener('click', () => {
        this.state.autoFit = true;
        this.fitPreviewToViewport();
      });

      // Close modals on Escape
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          this.closeSavedModal();
          this.closeConfirmModal(null);
        }
      });
    },

    /* ---------------- Logo Handling ---------------- */
    async handleLogoFile(file) {
      const errorEl = document.getElementById('logoErrorMsg');
      errorEl.classList.add('hidden');
      errorEl.textContent = '';

      if (file.type !== 'image/png') {
        errorEl.textContent = 'Invalid file format. Please upload a transparent PNG (.png) image.';
        errorEl.classList.remove('hidden');
        return;
      }

      const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
      if (file.size > MAX_BYTES) {
        errorEl.textContent = 'Logo exceeds the 5 MB size limit. Please choose a smaller PNG.';
        errorEl.classList.remove('hidden');
        return;
      }

      const reader = new FileReader();
      reader.onload = async (ev) => {
        const dataUrl = ev.target?.result;
        if (!dataUrl || typeof dataUrl !== 'string') {
          errorEl.textContent = 'Failed to read PNG file.';
          errorEl.classList.remove('hidden');
          return;
        }

        // Verify image integrity before storing
        const testImg = new Image();
        testImg.onload = async () => {
          this.state.invoice.company.logo = dataUrl;
          const dominant = await ColorEngine.extractDominantColor(dataUrl);
          this.state.invoice.design.extractedColor = dominant;

          if (this.state.invoice.design.autoColor) {
            this.state.invoice.design.accentColor = dominant;
          }

          this.syncBrandingUI();
          this.updatePreview();
          this.scheduleAutosave();
          this.showToast('PNG logo uploaded and brand color extracted.', 'success');
        };
        testImg.onerror = () => {
          errorEl.textContent = 'Corrupted or unreadable PNG image.';
          errorEl.classList.remove('hidden');
        };
        testImg.src = dataUrl;
      };
      reader.onerror = () => {
        errorEl.textContent = 'Error reading uploaded file.';
        errorEl.classList.remove('hidden');
      };
      reader.readAsDataURL(file);
    },

    /* ---------------- Form & UI Sync ---------------- */
    syncFormFromState() {
      const inv = this.state.invoice;
      document.querySelectorAll('[data-path]').forEach((el) => {
        const path = el.getAttribute('data-path');
        const val = this.getNestedValue(inv, path);
        if (el.type === 'checkbox') {
          el.checked = Boolean(val);
        } else {
          el.value = val ?? '';
        }
      });

      document.getElementById('invDiscountFields').classList.toggle('hidden', !inv.discount?.enabled);
      document.getElementById('shippingFields').classList.toggle('hidden', !inv.charges?.shipping?.enabled);
      document.getElementById('otherChargeFields').classList.toggle('hidden', !inv.charges?.other?.enabled);

      this.updatePaymentMethodFieldsUI();
      this.syncTemplateUI();
      this.syncBrandingUI();
      ExportEngine.syncPrintPageRule(inv.design?.pageLayout);
    },

    updatePaymentMethodFieldsUI() {
      const method = this.state.invoice.payment?.method || '';
      const customWrap = document.getElementById('payCustomMethodWrap');
      if (customWrap) {
        customWrap.classList.toggle('hidden', method !== 'Other');
      }

      const bankFields = document.querySelectorAll('.pay-group-bank');
      const upiFields = document.querySelectorAll('.pay-group-upi');
      const refFields = document.querySelectorAll('.pay-group-ref');
      const refLabel = document.getElementById('payReferenceLabel');

      // Show relevant method fields while keeping Cash clean
      const showBank = method === 'Bank Transfer' || method === 'Other' || method === '';
      const showUpi = method === 'UPI' || method === 'Other' || method === '';
      const showRef = method !== 'Cash';

      bankFields.forEach((el) => el.classList.toggle('hidden', !showBank));
      upiFields.forEach((el) => el.classList.toggle('hidden', !showUpi));
      refFields.forEach((el) => el.classList.toggle('hidden', !showRef));

      if (refLabel) {
        if (method === 'Cheque') refLabel.textContent = 'Cheque Number';
        else if (method === 'PayPal') refLabel.textContent = 'PayPal Email / Transaction ID';
        else if (method === 'Credit Card' || method === 'Debit Card') refLabel.textContent = 'Card Last 4 Digits / Auth Ref';
        else refLabel.textContent = 'Transaction / Reference ID';
      }
    },

    syncTemplateUI() {
      const activeTpl = this.state.invoice.design?.template || 'classic';
      document.querySelectorAll('.template-card').forEach((card) => {
        const isSelected = card.getAttribute('data-template') === activeTpl;
        card.classList.toggle('active', isSelected);
        card.setAttribute('aria-checked', String(isSelected));
      });
    },

    syncBrandingUI() {
      const { logo } = this.state.invoice.company;
      const { accentColor, autoColor, extractedColor } = this.state.invoice.design;

      const previewImg = document.getElementById('editorLogoPreview');
      const placeholder = document.getElementById('editorLogoPlaceholder');
      const removeBtn = document.getElementById('btnRemoveLogo');

      if (DOM.hasText(logo)) {
        previewImg.src = logo;
        previewImg.classList.remove('hidden');
        placeholder.classList.add('hidden');
        removeBtn.classList.remove('hidden');
      } else {
        previewImg.removeAttribute('src');
        previewImg.classList.add('hidden');
        placeholder.classList.remove('hidden');
        removeBtn.classList.add('hidden');
      }

      const hex = (accentColor || ColorEngine.DEFAULT_ACCENT).toUpperCase();
      document.getElementById('accentColorPicker').value = hex;
      document.getElementById('accentHexDisplay').textContent = hex;

      const badge = document.getElementById('colorModeBadge');
      if (!autoColor) {
        badge.textContent = 'Manual';
      } else if (extractedColor) {
        badge.textContent = 'From Logo';
      } else {
        badge.textContent = 'Default';
      }
    },

    /* ---------------- Dynamic Line Items Editor ---------------- */
    getLiveItem(index, itemId) {
      const list = this.state.invoice.items;
      if (list[index] && list[index].id === itemId) return list[index];
      const found = list.find((it) => it.id === itemId);
      if (found) return found;
      if (!list[index]) list[index] = createEmptyItem();
      return list[index];
    },

    renderLineItemsEditor() {
      const container = document.getElementById('lineItemsContainer');
      container.innerHTML = '';
      const calc = CalculationEngine.calculate(this.state.invoice);

      this.state.invoice.items.forEach((item, index) => {
        const itemId = item.id;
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
        totalBadge.setAttribute('data-item-total-id', itemId);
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
        const onNameInput = (e) => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          liveItem.name = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        };
        nameInput.addEventListener('input', onNameInput);
        nameInput.addEventListener('change', onNameInput);
        nameField.appendChild(nameInput);

        const descField = DOM.el('div', 'field col-span-2');
        const descInput = DOM.el('textarea');
        descInput.rows = 2;
        descInput.placeholder = 'Optional detailed description';
        descInput.value = item.description || '';
        const onDescInput = (e) => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          liveItem.description = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        };
        descInput.addEventListener('input', onDescInput);
        descInput.addEventListener('change', onDescInput);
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
          inp.value = val ?? '';
          const handleNum = (e) => {
            this.state.userHasEdited = true;
            const liveItem = this.getLiveItem(index, itemId);
            onVal(liveItem, e.target.value);
            this.validateItems();
            this.refreshItemTotalsDisplay();
            this.updatePreview();
            this.scheduleAutosave();
          };
          inp.addEventListener('input', handleNum);
          inp.addEventListener('change', handleNum);
          f.appendChild(inp);
          return f;
        };

        metricsGrid.appendChild(mkNumField('Quantity', item.quantity, 'any', (liveItem, v) => {
          const cleaned = String(v).replace(/,/g, '').trim();
          const parsed = parseFloat(cleaned);
          liveItem.quantity = cleaned === '' || !Number.isFinite(parsed) ? 0 : Math.max(0, parsed);
        }));

        const unitField = DOM.el('div', 'field');
        unitField.appendChild(DOM.el('label', '', 'Unit'));
        const unitInp = DOM.el('input');
        unitInp.type = 'text';
        unitInp.placeholder = 'pcs / hrs';
        unitInp.value = item.unit || '';
        const onUnitInput = (e) => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          liveItem.unit = e.target.value;
          this.updatePreview();
          this.scheduleAutosave();
        };
        unitInp.addEventListener('input', onUnitInput);
        unitInp.addEventListener('change', onUnitInput);
        unitField.appendChild(unitInp);
        metricsGrid.appendChild(unitField);

        metricsGrid.appendChild(mkNumField('Unit Price', item.unitPrice, 'any', (liveItem, v) => {
          const cleaned = String(v).replace(/,/g, '').trim();
          const parsed = parseFloat(cleaned);
          liveItem.unitPrice = cleaned === '' || !Number.isFinite(parsed) ? 0 : Math.max(0, parsed);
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
        const onDiscInput = (e) => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          if (!liveItem.discount) liveItem.discount = { type: 'percentage', value: 0 };
          const cleaned = String(e.target.value).replace(/,/g, '').trim();
          const parsed = parseFloat(cleaned);
          liveItem.discount.value = cleaned === '' || !Number.isFinite(parsed) ? 0 : Math.max(0, parsed);
          this.validateItems();
          this.refreshItemTotalsDisplay();
          this.updatePreview();
          this.scheduleAutosave();
        };
        discInp.addEventListener('input', onDiscInput);
        discInp.addEventListener('change', onDiscInput);
        const discTypeBtn = DOM.el('button', 'btn btn-secondary btn-xs', item.discount?.type === 'fixed' ? 'Amt' : '%');
        discTypeBtn.type = 'button';
        discTypeBtn.title = 'Toggle Percentage (%) / Fixed Amount discount';
        discTypeBtn.addEventListener('click', () => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          if (!liveItem.discount) liveItem.discount = { type: 'percentage', value: 0 };
          liveItem.discount.type = liveItem.discount.type === 'fixed' ? 'percentage' : 'fixed';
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
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          if (!liveItem.tax) liveItem.tax = { enabled: false, rate: 0, label: '', category: 'GST' };
          liveItem.tax.enabled = e.target.checked;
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
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          if (!liveItem.tax) liveItem.tax = { enabled: true, rate: 0, label: '', category: 'GST' };
          liveItem.tax.category = e.target.value;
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
        const onTaxRateInput = (e) => {
          this.state.userHasEdited = true;
          const liveItem = this.getLiveItem(index, itemId);
          if (!liveItem.tax) liveItem.tax = { enabled: true, rate: 0, label: '', category: 'GST' };
          const cleaned = String(e.target.value).replace(/,/g, '').trim();
          const parsed = parseFloat(cleaned);
          liveItem.tax.rate = cleaned === '' || !Number.isFinite(parsed) ? 0 : Math.max(0, parsed);
          if (liveItem.tax.rate > 0) {
            liveItem.tax.enabled = true;
            taxCheck.checked = true;
          } else {
            liveItem.tax.enabled = false;
            taxCheck.checked = false;
          }
          this.validateItems();
          this.refreshItemTotalsDisplay();
          this.updatePreview();
          this.scheduleAutosave();
        };
        taxRateInp.addEventListener('input', onTaxRateInput);
        taxRateInp.addEventListener('change', onTaxRateInput);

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
          issues.push(`Item #${idx + 1} cannot have negative quantity or price.`);
        }
        if (it.discount?.type === 'percentage' && it.discount.value > 100) {
          issues.push(`Item #${idx + 1} percentage discount cannot exceed 100%.`);
        }
        if (it.tax?.enabled && (it.tax.rate < 0 || it.tax.rate > 100)) {
          issues.push(`Item #${idx + 1} tax rate must be between 0% and 100%.`);
        }
      });

      if (issues.length > 0) {
        banner.textContent = issues[0];
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    },

    moveItem(index, delta) {
      const targetIdx = index + delta;
      const list = this.state.invoice.items;
      if (targetIdx < 0 || targetIdx >= list.length) return;
      [list[index], list[targetIdx]] = [list[targetIdx], list[index]];
      this.renderLineItemsEditor();
      this.updatePreview();
      this.scheduleAutosave();
    },

    duplicateItem(index) {
      const copy = JSON.parse(JSON.stringify(this.state.invoice.items[index]));
      copy.id = generateId('item');
      this.state.invoice.items.splice(index + 1, 0, copy);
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

    /* ---------------- Live Preview & Responsive Zoom ---------------- */
    updatePreview() {
      const viewport = document.getElementById('previewViewport');
      const prevScrollTop = viewport ? viewport.scrollTop : 0;
      const prevScrollLeft = viewport ? viewport.scrollLeft : 0;

      const target = document.getElementById('liveInvoiceRenderTarget');
      const calc = CalculationEngine.calculate(this.state.invoice);
      const layout = getPageLayoutSpec(this.state.invoice.design?.pageLayout);
      const sheet = DocumentRenderer.renderFullDocument(this.state.invoice, calc);
      target.style.width = `${layout.widthPx}px`;
      target.replaceChildren(sheet);

      // Re-sync stage dimensions for current zoom without resetting scroll position
      this.setZoom(this.state.zoom);
      if (viewport) {
        viewport.scrollTop = prevScrollTop;
        viewport.scrollLeft = prevScrollLeft;
      }

      const summary = document.getElementById('previewMetaSummary');
      summary.textContent = `${layout.label} • Total: ${CalculationEngine.formatCurrency(calc.grandTotal, calc.currency)}`;

      const statusBadge = document.getElementById('editorPaymentStatusBadge');
      const dueHint = document.getElementById('editorBalanceDueText');
      if (statusBadge) {
        statusBadge.textContent = calc.paymentStatus;
        statusBadge.className = 'pay-status-pill ' + (
          calc.paymentStatus === 'Paid'
            ? 'status-paid'
            : calc.paymentStatus === 'Partially Paid'
              ? 'status-partial'
              : 'status-unpaid'
        );
      }
      if (dueHint) {
        dueHint.textContent = `Balance Due: ${CalculationEngine.formatCurrency(calc.balanceDue, calc.currency)}`;
      }
    },

    setupResponsiveZoom() {
      const viewport = document.getElementById('previewViewport');
      if (window.ResizeObserver && viewport) {
        const ro = new ResizeObserver(() => {
          if (this.state.autoFit) this.fitPreviewToViewport();
        });
        ro.observe(viewport);
      }
      window.addEventListener('resize', () => {
        if (this.state.autoFit) this.fitPreviewToViewport();
      });
      this.fitPreviewToViewport();
    },

    fitPreviewToViewport() {
      const viewport = document.getElementById('previewViewport');
      if (!viewport) return;
      const layout = getPageLayoutSpec(this.state.invoice.design?.pageLayout);
      const rectWidth = viewport.clientWidth || viewport.getBoundingClientRect().width;
      if (rectWidth <= 0) return;
      const padding = rectWidth < 600 ? 16 : 36;
      const availableW = Math.max(240, rectWidth - padding);
      const idealZoom = Math.min(1, +(availableW / layout.widthPx).toFixed(3));
      this.setZoom(Math.max(0.3, idealZoom));
    },

    setZoom(zoom) {
      this.state.zoom = zoom;
      const layout = getPageLayoutSpec(this.state.invoice.design?.pageLayout);
      const stage = document.getElementById('previewStage');
      const target = document.getElementById('liveInvoiceRenderTarget');
      const sheet = target.querySelector('.a4-sheet');
      const docHeight = sheet ? Math.max(layout.heightPx, sheet.offsetHeight) : layout.heightPx;
      const scaledW = Math.round(layout.widthPx * zoom);
      const scaledH = Math.round(docHeight * zoom);
      target.style.width = `${layout.widthPx}px`;
      target.style.transform = `scale(${zoom})`;
      target.style.transformOrigin = 'top left';
      stage.style.width = `${scaledW}px`;
      stage.style.height = `${scaledH}px`;
      stage.style.minHeight = `${scaledH}px`;
      document.getElementById('zoomLevelText').textContent = `${Math.round(zoom * 100)}%`;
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
      if (this.state.autosaveTimer) clearTimeout(this.state.autosaveTimer);
      this.state.autosaveTimer = setTimeout(() => this.persistCurrentInvoice(), 550);
    },

    async persistCurrentInvoice() {
      try {
        const saved = await StorageEngine.saveInvoice(this.state.invoice);
        // Update metadata in-place so live object references in editor listeners are never detached
        this.state.invoice.updatedAt = saved.updatedAt;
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
      const warning = document.getElementById('duplicateInvoiceWarning');
      if (!currentNum) {
        warning.classList.add('hidden');
        return;
      }
      const isDup = this.state.savedInvoices.some(
        (inv) => inv.id !== this.state.invoice.id && String(inv.invoice?.number || '').trim().toLowerCase() === currentNum
      );
      warning.classList.toggle('hidden', !isDup);
    },

    async handleNewInvoice() {
      const confirmed = await this.openConfirmDialog({
        title: 'Create New Invoice',
        message: 'Your current invoice is saved locally. Start a fresh blank invoice?',
        confirmText: 'Create New'
      });
      if (!confirmed) return;

      const prefs = StorageEngine.getPrefs();
      const nextNum = this.generateNextInvoiceNumber();
      this.state.invoice = createDefaultInvoice(nextNum, prefs.defaultTemplate || 'classic');
      this.syncFormFromState();
      this.renderLineItemsEditor();
      this.updatePreview();
      await this.persistCurrentInvoice();
      this.showToast(`Started new invoice ${nextNum}`, 'success');
    },

    openSavedModal() {
      const modal = document.getElementById('savedInvoicesModal');
      modal.classList.remove('hidden');
      document.getElementById('savedSearchInput').value = '';
      this.renderSavedInvoicesList('');
    },

    closeSavedModal() {
      document.getElementById('savedInvoicesModal').classList.add('hidden');
    },

    renderSavedInvoicesList(query = '') {
      const listEl = document.getElementById('savedInvoicesList');
      listEl.innerHTML = '';
      const q = query.trim().toLowerCase();

      const filtered = this.state.savedInvoices.filter((inv) => {
        if (!q) return true;
        const haystack = [
          inv.invoice?.number,
          inv.client?.name,
          inv.client?.company,
          inv.company?.name
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });

      if (filtered.length === 0) {
        listEl.appendChild(
          DOM.el('div', 'empty-saved-state', q ? 'No matching saved invoices found.' : 'No saved invoices yet. Your work autosaves automatically.')
        );
        return;
      }

      filtered.forEach((inv) => {
        const calc = CalculationEngine.calculate(inv);
        const isCurrent = inv.id === this.state.invoice.id;

        const row = DOM.el('div', `saved-item-row ${isCurrent ? 'active-record' : ''}`);
        const info = DOM.el('div', 'saved-item-info');
        const title = DOM.el(
          'div',
          'saved-item-title',
          `${inv.invoice?.number || 'Untitled'}${isCurrent ? ' (Active)' : ''}`
        );
        const clientLabel = inv.client?.company || inv.client?.name || 'No client specified';
        const sub = DOM.el(
          'div',
          'saved-item-sub',
          `${clientLabel} • ${DOM.formatDate(inv.invoice?.issueDate) || 'No date'} • ${CalculationEngine.formatCurrency(calc.grandTotal, calc.currency)}`
        );
        info.append(title, sub);

        const actions = DOM.el('div', 'saved-item-actions');

        const loadBtn = DOM.el('button', 'btn btn-primary btn-xs', 'Open');
        loadBtn.type = 'button';
        loadBtn.addEventListener('click', () => {
          this.state.invoice = this.normalizeInvoiceSchema(JSON.parse(JSON.stringify(inv)));
          this.state.userHasEdited = false;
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
        renameBtn.addEventListener('click', async () => {
          const newNum = await this.openConfirmDialog({
            title: 'Rename Invoice Number',
            message: 'Enter a new invoice number or label for this record:',
            promptValue: inv.invoice?.number || '',
            promptLabel: 'Invoice Number',
            confirmText: 'Save Name'
          });
          if (!newNum || !newNum.trim()) return;
          inv.invoice.number = newNum.trim();
          await StorageEngine.saveInvoice(inv);
          if (inv.id === this.state.invoice.id) {
            this.state.invoice.invoice.number = newNum.trim();
            this.syncFormFromState();
            this.updatePreview();
          }
          this.state.savedInvoices = await StorageEngine.getAllInvoices();
          this.renderSavedInvoicesList(document.getElementById('savedSearchInput').value);
          this.showToast('Invoice renamed.', 'success');
        });

        const dupBtn = DOM.el('button', 'btn btn-secondary btn-xs', 'Duplicate');
        dupBtn.type = 'button';
        dupBtn.addEventListener('click', async () => {
          const copy = JSON.parse(JSON.stringify(inv));
          copy.id = generateId('inv');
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
        delBtn.addEventListener('click', async () => {
          const ok = await this.openConfirmDialog({
            title: 'Delete Saved Invoice',
            message: `Permanently delete "${inv.invoice?.number || 'this invoice'}" from your browser? This cannot be undone.`,
            confirmText: 'Delete',
            danger: true
          });
          if (!ok) return;
          await StorageEngine.deleteInvoice(inv.id);
          this.state.savedInvoices = await StorageEngine.getAllInvoices();
          this.updateSavedCountBadge();
          this.renderSavedInvoicesList(document.getElementById('savedSearchInput').value);
          this.showToast('Invoice deleted.', 'info');
        });

        actions.append(loadBtn, renameBtn, dupBtn, delBtn);
        row.append(info, actions);
        listEl.appendChild(row);
      });
    },

    /* ---------------- Custom Accessible Confirmation / Prompt Modal ---------------- */
    _confirmResolver: null,

    openConfirmDialog({ title, message, promptValue = null, promptLabel = '', confirmText = 'Confirm', danger = false }) {
      return new Promise((resolve) => {
        this._confirmResolver = resolve;
        const modal = document.getElementById('confirmModal');
        document.getElementById('confirmModalTitle').textContent = title;
        document.getElementById('confirmModalMessage').textContent = message;

        const promptWrap = document.getElementById('confirmPromptWrapper');
        const promptInput = document.getElementById('confirmPromptInput');
        if (promptValue !== null) {
          promptWrap.classList.remove('hidden');
          document.getElementById('confirmPromptLabel').textContent = promptLabel;
          promptInput.value = promptValue;
        } else {
          promptWrap.classList.add('hidden');
        }

        const okBtn = document.getElementById('btnConfirmOk');
        okBtn.textContent = confirmText;
        okBtn.className = danger ? 'btn btn-ghost-danger' : 'btn btn-primary';

        const cleanupAndResolve = (val) => {
          modal.classList.add('hidden');
          this._confirmResolver = null;
          resolve(val);
        };

        okBtn.onclick = () => cleanupAndResolve(promptValue !== null ? promptInput.value : true);
        document.getElementById('btnConfirmCancel').onclick = () => cleanupAndResolve(null);
        document.getElementById('btnCloseConfirmModal').onclick = () => cleanupAndResolve(null);

        modal.classList.remove('hidden');
        if (promptValue !== null) promptInput.focus();
      });
    },

    closeConfirmModal(val) {
      if (this._confirmResolver) {
        const res = this._confirmResolver;
        this._confirmResolver = null;
        document.getElementById('confirmModal').classList.add('hidden');
        res(val);
      }
    },

    /* ---------------- Toast Notifications ---------------- */
    showToast(message, type = 'info') {
      const container = document.getElementById('toastContainer');
      const toast = DOM.el('div', `toast toast-${type}`, message);
      container.appendChild(toast);
      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.25s ease';
        setTimeout(() => toast.remove(), 260);
      }, 3600);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => AppController.init());
  } else {
    AppController.init();
  }
})();
