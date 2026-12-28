import { Injectable, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { getViewableProjects } from '../common/permissions-helper';
import { compareDocument, ExpectedDocument } from './reconciliation';
import { SettingsService } from '../settings/settings.service';
// v2.1 - supplier_email removed from PurchaseOrder payload

@Injectable()
export class DaftraService {
  constructor(
    private prisma: PrismaService,
    private settingsService: SettingsService,
  ) {}

  private async getDaftraConfig() {
    let settings: Record<string, string> = {};
    try {
      settings = await this.settingsService.getSettings();
    } catch (err) {
      console.warn('System settings not loaded - skipping DB fetch');
    }
    const domain = settings['DAFTRA_DOMAIN'] || 'example';
    const apiKey =
      settings['DAFTRA_API_KEY'] || process.env.DAFTRA_API_KEY || '';
    const baseUrl = `https://${domain}.daftra.com/v2/api`;
    return { baseUrl, apiKey, domain };
  }

  // ────────────────────────────────────────────────────────────
  //  COST CENTERS - مراكز التكاليف
  // ────────────────────────────────────────────────────────────

  /** Fetch all cost centers defined in Daftra */
  async getDaftraCostCenters() {
    const { baseUrl, apiKey } = await this.getDaftraConfig();
    try {
      const allItems: any[] = [];
      let page = 1;
      let hasMore = true;
      const seenIds = new Set();

      while (hasMore && page <= 50) {
        const resp = await fetch(
          `${baseUrl}/entity/cost_center/list?page=${page}&limit=500`,
          {
            headers: { APIKEY: apiKey, Accept: 'application/json' },
          },
        );
        const data = await resp.json().catch(() => ({}));
        const items = data?.data || [];

        if (items.length > 0) {
          let addedNew = false;
          for (const item of items) {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              allItems.push(item);
              addedNew = true;
            }
          }
          if (!addedNew) {
            hasMore = false;
          } else {
            page++;
          }
        } else {
          hasMore = false;
        }
      }
      return allItems;
    } catch {
      return [];
    }
  }

  /** Get all PMS projects with their Daftra cost center linking status */
  async getPmsProjects() {
    return this.prisma.project.findMany({
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        daftraCostCenterId: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Link a PMS project to a Daftra cost center */
  async linkProject(id: string, daftraCostCenterId: string | null) {
    return this.prisma.project.update({
      where: { id },
      data: {
        daftraCostCenterId:
          daftraCostCenterId === '' ? null : daftraCostCenterId,
      },
    });
  }

  /** Auto-create a cost center in Daftra for a PMS project, then link it */
  async createAndLinkCostCenter(projectId: string) {
    const { baseUrl, apiKey, domain } = await this.getDaftraConfig();

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) throw new BadRequestException('المشروع غير موجود');
    if (project.daftraCostCenterId)
      throw new BadRequestException(
        'هذا المشروع مربوط بالفعل بمركز تكاليف في دفترة',
      );

    const payload = {
      CostCenter: {
        name: project.name,
        code: project.code || project.name.replace(/\s+/g, '-'),
        is_active: 1,
      },
    };

    const resp = await fetch(`https://${domain}.daftra.com/api2/cost_centers`, {
      method: 'POST',
      headers: {
        APIKEY: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      const err = await resp.text().catch(() => '');
      throw new BadRequestException(
        `فشل إنشاء مركز التكاليف في دفترة: ${resp.status} - ${err}`,
      );
    }

    const result = await resp.json();
    const daftraId = result?.id?.toString();
    if (!daftraId)
      throw new BadRequestException('لم يُعِد دفترة معرّف مركز التكاليف');

    // Link locally
    await this.prisma.project.update({
      where: { id: projectId },
      data: { daftraCostCenterId: daftraId },
    });

    return { status: 'created', daftraId, projectName: project.name };
  }

  async syncCostCenters() {
    const { baseUrl, apiKey, domain } = await this.getDaftraConfig();

    if (!apiKey || domain === 'example' || !domain) {
      throw new BadRequestException(
        'إعدادات الربط غير مكتملة. يرجى إدخال الدومين ومفتاح API.',
      );
    }

    try {
      const response = await fetch(`${baseUrl}/entity/client/list?limit=1`, {
        headers: {
          APIKEY: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'No response body');
        throw new BadRequestException(
          `مفتاح غير صالح أو حساب منتهي الصلاحية. سيرفر دفترة قال: ${response.status} ${response.statusText} - ${errorText}`,
        );
      }

      return {
        status: 'success',
        synced: 0,
        message: 'تم التحقق من الاتصال بنجاح.',
      };
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('فشل الاتصال: ' + err.message);
    }
  }

  async getDaftraClients() {
    const { baseUrl, apiKey } = await this.getDaftraConfig();
    try {
      const allClients: any[] = [];
      let page = 1;
      let hasMore = true;
      const seenIds = new Set();

      while (hasMore && page <= 50) {
        // Increased safety to 50 pages to ensure full DB load
        const resp = await fetch(
          `${baseUrl}/entity/client/list?page=${page}&limit=500`,
          {
            headers: { APIKEY: apiKey, Accept: 'application/json' },
          },
        );
        const data = await resp.json().catch(() => ({}));
        const items = data?.data || [];

        if (items.length > 0) {
          // Deduplicate items
          let addedNew = false;
          for (const item of items) {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              allClients.push(item);
              addedNew = true;
            }
          }
          if (!addedNew) {
            hasMore = false; // Stop if page returned nothing new (fallback for bad APIs)
          } else {
            page++;
          }
        } else {
          hasMore = false;
        }
      }
      return allClients;
    } catch (err) {
      return [];
    }
  }

  async getDaftraSuppliers() {
    const { baseUrl, apiKey } = await this.getDaftraConfig();
    try {
      const allSuppliers: any[] = [];
      let page = 1;
      let hasMore = true;
      const seenIds = new Set();

      while (hasMore && page <= 50) {
        // Increased safety to 50 pages
        const resp = await fetch(
          `${baseUrl}/entity/supplier/list?page=${page}&limit=500`,
          {
            headers: { APIKEY: apiKey, Accept: 'application/json' },
          },
        );
        const data = await resp.json().catch(() => ({}));
        const items = data?.data || [];

        if (items.length > 0) {
          // Deduplicate items
          let addedNew = false;
          for (const item of items) {
            if (!seenIds.has(item.id)) {
              seenIds.add(item.id);
              allSuppliers.push(item);
              addedNew = true;
            }
          }
          if (!addedNew) {
            hasMore = false;
          } else {
            page++;
          }
        } else {
          hasMore = false;
        }
      }
      return allSuppliers;
    } catch (err) {
      return [];
    }
  }

  async getPmsSuppliers() {
    return this.prisma.supplier.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async linkSupplier(id: string, daftraSupplierId: string | null) {
    return this.prisma.supplier.update({
      where: { id },
      data: {
        daftraSupplierId: daftraSupplierId === '' ? null : daftraSupplierId,
      },
    });
  }

  async getPmsClients() {
    return this.prisma.client.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async linkClient(id: string, daftraClientId: string | null) {
    return this.prisma.client.update({
      where: { id },
      data: { daftraClientId: daftraClientId === '' ? null : daftraClientId },
    });
  }

  async pushInvoice(invoiceId: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        contract: {
          include: {
            subcontractor: true,
            project: { include: { client: true } },
          },
        },
        details: { include: { boqItem: true } },
      },
    });

    if (!invoice || invoice.status !== 'CERTIFIED') {
      throw new BadRequestException(
        'Only certified invoices can be pushed to Daftra',
      );
    }

    if (invoice.daftraInvoiceId) throw new BadRequestException('المستخلص مرتبط بالفعل؛ تحقق من المطابقة قبل أي ترحيل آخر.');
    const isMainContract = invoice.contract.type === 'MAIN_CONTRACT';
    const totalDeductions =
      invoice.retentionAmount +
      invoice.advanceDeduction +
      invoice.delayPenalty +
      invoice.otherDeductions;
    const { baseUrl, apiKey, domain } = await this.getDaftraConfig();

    // Build items array
    const items: any[] = invoice.details.map((detail: any, index: number) => ({
      item:
        detail.boqItem.itemCode ||
        detail.boqItem.description ||
        `بند ${index + 1}`,
      description: detail.boqItem.description || '',
      unit_price: Number(detail.unitPrice),
      quantity: Number(detail.currentQty),
      tax1: 1, // Defaulting to tax applied
    }));

    // Add deductions
    if (totalDeductions > 0 && !invoice.deferDeductions) {
      const deductionTax = invoice.deductionTiming === 'BEFORE_VAT' ? 1 : 0;
      items.push({
        item: 'DEDUCTIONS',
        description: `استقطاعات: ضمان حسن تنفيذ ${invoice.retentionAmount} ريال${invoice.advanceDeduction > 0 ? ` | دفعة مقدمة ${invoice.advanceDeduction}` : ''}${invoice.delayPenalty > 0 ? ` | غرامة تأخير ${invoice.delayPenalty}` : ''}${invoice.otherDeductions > 0 ? ` | أخرى ${invoice.otherDeductions}` : ''}`,
        unit_price: -Number(totalDeductions),
        quantity: 1,
        tax1: deductionTax,
      });
    }

    let daftraPayload: any = {};
    let apiUrl = '';

    if (isMainContract) {
      // ────────────────────────────────────────────────────────
      // ESTIMATE (MAIN_CONTRACT) - عرض سعر / أمر بيع
      // ────────────────────────────────────────────────────────
      const client = invoice.contract.project?.client;
      if (!client?.daftraClientId) {
        throw new BadRequestException(
          `لا يمكن ترحيل المستخلص. العميل/الجهة المالكة "${client?.name || ''}" غير مربوط بدفترة.`,
        );
      }

      daftraPayload = {
        Estimate: {
          staff_id: 1,
          client_id: Number(client.daftraClientId),
          date: new Date().toISOString().split('T')[0],
          draft: 1,
          status: 4,
          notes: `مستخلص مبيعات رقم: ${invoice.invoiceNumber} | مشروع: ${invoice.contract.project?.name}${invoice.deferDeductions ? ' | الاستقطاعات مؤجلة للمستخلص القادم' : ''}`,
        },
        InvoiceItem: items,
      };

      if (invoice.contract.project?.daftraCostCenterId) {
        daftraPayload.CostCenter = [
          {
            cost_center_id: Number(invoice.contract.project.daftraCostCenterId),
            percentage: 100,
          },
        ];
      }

      apiUrl = `https://${domain}.daftra.com/api2/estimates`;
    } else {
      // ────────────────────────────────────────────────────────
      // PURCHASE ORDER (SUBCONTRACT) - يستخدم purchase_orders endpoint
      // ────────────────────────────────────────────────────────
      const supplier = invoice.contract.subcontractor;
      if (!supplier?.daftraSupplierId) {
        throw new BadRequestException(
          `لا يمكن ترحيل المستخلص. المقاول/المورد "${supplier?.name || ''}" غير مربوط بدفترة.`,
        );
      }

      const companyProfile = await this.prisma.companyProfile.findUnique({
        where: { id: '1' },
      });

      let supplierEmail = '';
      if (supplier.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supplier.email)) {
        supplierEmail = supplier.email;
      } else if (companyProfile?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(companyProfile.email)) {
        supplierEmail = companyProfile.email;
      } else {
        throw new BadRequestException(
          `لا يمكن ترحيل المستخلص للمقاول "${supplier.name}". البريد الإلكتروني للمقاول غير مسجل في النظام. يرجى إضافة البريد الإلكتروني للمقاول من صفحة جهات الاتصال، أو التأكد من وجود بريد إلكتروني في ملف الشركة.`,
        );
      }

      daftraPayload = {
        PurchaseOrder: {
          staff_id: 1,
          supplier_id: Number(supplier.daftraSupplierId),
          supplier_email: supplierEmail,
          date: new Date().toISOString().split('T')[0],
          draft: 1,
          status: 4,
          notes: `مستخلص مورد/مقاول باطن رقم: ${invoice.invoiceNumber} | مشروع: ${invoice.contract.project?.name}${invoice.deferDeductions ? ' | الاستقطاعات مؤجلة للمستخلص القادم' : ''}`,
        },
        Supplier: {
          id: Number(supplier.daftraSupplierId),
          email: supplierEmail,
        },
        PurchaseOrderItem: items,
      };

      if (invoice.contract.project?.daftraCostCenterId) {
        daftraPayload.CostCenter = [
          {
            cost_center_id: Number(invoice.contract.project.daftraCostCenterId),
            percentage: 100,
          },
        ];
      }

      // استخدام purchase_orders بدلاً من purchase_invoices
      // لأن purchase_invoices يتطلب بنية PurchaseInvoice مختلفة
      apiUrl = `https://${domain}.daftra.com/api2/purchase_orders`;
    }

    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          APIKEY: apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(daftraPayload),
      });

      const rawText = await response.text();
      let responseData: any = {};
      try {
        responseData = JSON.parse(rawText);
      } catch (e) {
        // ignore parse error
      }

      if (!response.ok || responseData.code === 400 || responseData.error) {
        throw new Error(`دفترة رفض الطلب: ${rawText}`);
      }

      const invoiceDaftraId =
        responseData.id ||
        responseData.Estimate?.id ||
        responseData.Invoice?.id ||
        responseData.PurchaseOrder?.id ||
        responseData.PurchaseInvoice?.id ||
        responseData.data?.id ||
        responseData.result?.id ||
        responseData.invoice_id;

      if (!invoiceDaftraId) {
        throw new Error(
          `دفترة قَبِل الطلب لكنه لم يعط رقم فاتورة! الرد الكامل: ${rawText}`,
        );
      }

      await this.prisma.invoice.update({
        where: { id: invoice.id },
        data: { daftraInvoiceId: invoiceDaftraId.toString() },
      });

      return {
        status: 'Invoice pushed successfully',
        externalId: invoiceDaftraId,
      };
    } catch (error: any) {
      throw new BadRequestException(
        `فشل ترحيل المستخلص إلى دفترة: ${error.message}`,
      );
    }
  }

  async testPo() {
    try {
      const { baseUrl, apiKey } = await this.getDaftraConfig();
      // Fetch the first purchase order list from V2 API
      const res = await fetch(`${baseUrl}/entity/purchase_order/list?limit=1`, {
        method: 'GET',
        headers: { APIKEY: apiKey, Accept: 'application/json' },
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch (e) {
        return { rawText: text, error: 'Failed to parse JSON' };
      }
    } catch (err: any) {
      return { error: err.message };
    }
  }

  /**
   * Push an approved Purchase Order (PO) to Daftra
   */
  async pushPurchaseOrder(poId: string) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: {
        project: true,
        supplier: true,
        items: { include: { material: true } },
      },
    });

    if (!po) throw new BadRequestException('طلب الشراء غير موجود');
    if (po.daftraId) throw new BadRequestException('أمر الشراء مرتبط بالفعل؛ تحقق من المطابقة قبل أي ترحيل آخر.');

    const { baseUrl, apiKey, domain } = await this.getDaftraConfig();

    if (!po.supplier?.daftraSupplierId) {
      throw new BadRequestException(
        `المورد "${po.supplier?.name}" غير مربوط بدفترة! يرجى الذهاب لصفحة "إعدادات دفترة" وربط هذا المورد قبل تصدير أمر الشراء.`,
      );
    }

    const payloadPurchaseOrder: any = {
      staff_id: 1, // REQUIRED by Daftra
      supplier_id: Number(po.supplier.daftraSupplierId), // Explicitly link the supplier
      date: new Date().toISOString().split('T')[0],
      notes: `PO from PMS | Project: ${po.project?.name || 'N/A'} | Supplier: ${po.supplier?.name || 'N/A'}`,
    };

    let supplierEmail = '';
    if (po.supplier.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(po.supplier.email)) {
      supplierEmail = po.supplier.email;
    } else {
      const companyProfile = await this.prisma.companyProfile.findUnique({
        where: { id: '1' },
      });
      if (companyProfile?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(companyProfile.email)) {
        supplierEmail = companyProfile.email;
      } else {
        throw new BadRequestException(
          `لا يمكن ترحيل أمر الشراء. البريد الإلكتروني للمورد "${po.supplier.name}" غير مسجل في النظام. يرجى إضافة البريد الإلكتروني للمورد من صفحة جهات الاتصال، أو التأكد من وجود بريد إلكتروني في ملف الشركة.`,
        );
      }
    }

    const daftraPayload: any = {
      PurchaseOrder: {
        ...payloadPurchaseOrder,
        supplier_email: supplierEmail,
        draft: 1,
        status: 4,
      },
      Supplier: {
        id: Number(po.supplier.daftraSupplierId),
        email: supplierEmail,
      },
      PurchaseOrderItem: po.items.map((item, index) => ({
        item: item.material.name || `مادة ${index + 1}`, // 'item' is required by Daftra V1 API
        description: item.material.name || '',
        quantity:
          typeof item.quantity === 'number' && item.quantity > 0
            ? item.quantity
            : 1,
        unit_price:
          typeof item.unitPrice === 'number' && item.unitPrice >= 0
            ? item.unitPrice
            : 0,
        tax1: po.taxAmount > 0 ? 1 : 0,
      })),
    };

    if (po.project?.daftraCostCenterId) {
      daftraPayload.CostCenter = [
        {
          cost_center_id: Number(po.project.daftraCostCenterId),
          percentage: 100,
        },
      ];
    }

    try {
      // Use the stable v1 API endpoint for purchase_order which perfectly matches the nested payload structure
      const response = await fetch(
        `https://${domain}.daftra.com/api2/purchase_orders`,
        {
          method: 'POST',
          headers: {
            APIKEY: apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(daftraPayload),
        },
      );

      const rawText = await response.text();
      let resData: any = {};
      try {
        resData = JSON.parse(rawText);
      } catch (e) {
        // ignore parse error
      }

      if (!response.ok || resData.code === 400 || resData.error) {
        throw new BadRequestException(
          `سيرفر دفترة يرفض أمر الشراء. الرد: ${rawText}`,
        );
      }

      const daftraId =
        resData?.id?.toString() ||
        resData?.PurchaseOrder?.id?.toString() ||
        resData?.data?.id?.toString() ||
        resData?.data?.PurchaseOrder?.id?.toString();
      if (!daftraId) throw new BadRequestException('استجابة دفترة لم تتضمن رقم المستند. تحقق يدوياً قبل إعادة الترحيل.');

      return { status: 'success', daftraId };
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        'فشل تقني في رفع أمر الشراء: ' + err.message,
      );
    }
  }

  /**
   * Push an Expense (Petty Cash/Site Expense) to Daftra
   */
  async pushExpense(expenseId: string) {
    const expense = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: { project: true },
    });

    if (!expense) throw new BadRequestException('المصروف غير موجود');

    const { apiKey, domain } = await this.getDaftraConfig();

    const daftraPayload: any = {
      Expense: {
        staff_id: 1,
        amount: expense.amount,
        date: new Date(expense.date).toISOString().split('T')[0],
        notes: `${expense.category} | ${expense.expenseNo} | ${expense.description} | Pushed from PMS`,
      },
    };

    if (expense.project?.daftraCostCenterId) {
      daftraPayload.CostCenter = [
        {
          cost_center_id: Number(expense.project.daftraCostCenterId),
          percentage: 100,
        },
      ];
    }

    try {
      const response = await fetch(
        `https://${domain}.daftra.com/api2/expenses`,
        {
          method: 'POST',
          headers: {
            APIKEY: apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(daftraPayload),
        },
      );

      const rawText = await response.text();
      let resData: any = {};
      try {
        resData = JSON.parse(rawText);
      } catch (e) {
        // ignore parse error
      }

      if (!response.ok || resData.code === 400 || resData.error) {
        throw new BadRequestException(
          `فشل ترحيل المصروف لدفترة. الرد: ${rawText}`,
        );
      }

      const daftraId =
        resData?.id?.toString() || resData?.Expense?.id?.toString();

      return { status: 'success', daftraId };
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        'فشل تقني في ترحيل المصروف: ' + err.message,
      );
    }
  }

  /**
   * Sync payment status from Daftra for an Invoice
   */
  private async reconcile(expected: ExpectedDocument) {
    const empty = { reference: expected.reference, externalId: expected.externalId, kind: expected.kind,
      localTotal: expected.localTotal, remoteTotal: null, difference: null, paymentVerified: false };
    if (!expected.externalId) return { ...empty, status: 'UNLINKED', reason: 'NO_LINK' };
    if (!/^\d+$/.test(expected.externalId)) return { ...empty, status: 'REVIEW', reason: 'IDENTITY' };
    const { apiKey, domain } = await this.getDaftraConfig();
    if (!apiKey || domain === 'example' || !/^[a-zA-Z0-9-]+$/.test(domain))
      return { ...empty, status: 'ERROR', reason: 'CONFIG' };
    const endpoint = expected.kind === 'ESTIMATE' ? 'estimates' : 'purchase_orders';
    try {
      const response = await fetch(`https://${domain}.daftra.com/api2/${endpoint}/${expected.externalId}`, {
        headers: { APIKEY: apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (response.status === 404) return { ...empty, status: 'MISSING', reason: 'NOT_FOUND' };
      if (!response.ok) return { ...empty, status: 'ERROR', reason: 'CONNECTION' };
      return compareDocument(expected, await response.json());
    } catch {
      return { ...empty, status: 'ERROR', reason: 'CONNECTION' };
    }
  }

  private invoiceExpected(invoice: any): ExpectedDocument {
    const main = invoice.contract.type === 'MAIN_CONTRACT';
    return { reference: invoice.invoiceNumber, externalId: invoice.daftraInvoiceId,
      kind: main ? 'ESTIMATE' : 'PURCHASE_ORDER', localTotal: invoice.netAmount,
      partyId: main ? invoice.contract.project?.client?.daftraClientId ?? null : invoice.contract.subcontractor?.daftraSupplierId ?? null,
      deferred: invoice.deferDeductions };
  }

  private poExpected(po: any): ExpectedDocument {
    return { reference: po.poNumber, externalId: po.daftraId, kind: 'PURCHASE_ORDER',
      localTotal: po.netAmount, partyId: po.supplier?.daftraSupplierId ?? null };
  }

  async projectReconciliation(projectId: string, user: any, pageInput: string) {
    if (!user || (!['Admin', 'System Admin'].includes(user.role) &&
      !['INVOICE_REVIEW', 'INVOICE_APPROVE', 'PO_APPROVE'].some(p => user.permissions?.includes(p))))
      throw new ForbiddenException('Not authorized to review reconciliation');
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true, managerId: true } });
    const viewable = getViewableProjects(user);
    if (!project || (viewable !== null && !viewable.includes(projectId) && project.managerId !== user.userId))
      throw new ForbiddenException('Project access denied');
    const page = Math.min(100000, Math.max(1, Math.floor(Number(pageInput) || 1)));
    const pageSize = 8;
    const invoiceWhere = { projectId, OR: [{ status: { in: ['CERTIFIED', 'PAID'] } }, { daftraInvoiceId: { not: null } }] };
    const poWhere = { projectId, OR: [{ status: { in: ['APPROVED', 'COMPLETED', 'DELIVERED'] } }, { daftraId: { not: null } }] };
    const admin = ['Admin', 'System Admin'].includes(user.role);
    const canInvoices = admin || ['INVOICE_REVIEW', 'INVOICE_APPROVE'].some(p => user.permissions?.includes(p));
    const canPurchases = admin || user.permissions?.includes('PO_APPROVE');
    const [invoiceCount, poCount] = await Promise.all([
      canInvoices ? this.prisma.invoice.count({ where: invoiceWhere }) : Promise.resolve(0),
      canPurchases ? this.prisma.purchaseOrder.count({ where: poWhere }) : Promise.resolve(0),
    ]);
    const skip = (page - 1) * pageSize;
    const invoiceTake = Math.min(pageSize, Math.max(0, invoiceCount - skip));
    const invoices = invoiceTake ? await this.prisma.invoice.findMany({ where: invoiceWhere,
      orderBy: [{ issueDate: 'desc' }, { id: 'asc' }], skip, take: invoiceTake,
      include: { contract: { include: { subcontractor: true, project: { include: { client: true } } } } },
    }) : [];
    const poTake = pageSize - invoices.length;
    const orders = canPurchases && poTake ? await this.prisma.purchaseOrder.findMany({ where: poWhere,
      orderBy: [{ issueDate: 'desc' }, { id: 'asc' }], skip: Math.max(0, skip - invoiceCount), take: poTake,
      include: { supplier: true },
    }) : [];
    const expected = [...invoices.map(i => this.invoiceExpected(i)), ...orders.map(p => this.poExpected(p))];
    const rows = [];
    for (let i = 0; i < expected.length; i += 4) rows.push(...await Promise.all(expected.slice(i, i + 4).map(e => this.reconcile(e))));
    return { page, pageSize, total: invoiceCount + poCount, checkedAt: new Date().toISOString(), rows };
  }

  async syncInvoicePaymentStatus(invoiceId: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { contract: { include: { subcontractor: true, project: { include: { client: true } } } } },
    });
    if (!invoice) throw new BadRequestException('المستخلص غير موجود');
    const reconciliation = await this.reconcile(this.invoiceExpected(invoice));
    return { paymentStatus: invoice.paymentStatus, paidAmount: invoice.paidAmount, paymentVerified: false, reconciliation };
  }

  async syncPurchaseOrderStatus(poId: string, daftraId: string) {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id: poId }, include: { supplier: true } });
    if (!po || po.daftraId !== daftraId) throw new BadRequestException('ربط أمر الشراء غير صالح');
    const reconciliation = await this.reconcile(this.poExpected(po));
    if (['ERROR', 'MISSING', 'REVIEW', 'DIFFERENCE'].includes(reconciliation.status))
      throw new BadRequestException('أمر الشراء يحتاج مطابقة؛ لم يتم تعديل الربط أو حالة أمر الشراء.');
    return { status: 'synced', reconciliation };
  }
}
