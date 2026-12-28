import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  // =====================
  // WAREHOUSES
  // =====================
  async createWarehouse(data: any) {
    const { name, location, projectId } = data;
    return this.prisma.warehouse.create({
      data: {
        name,
        location: location || null,
        ...(projectId && projectId !== '' ? { projectId } : {}),
      },
    });
  }

  async findAllWarehouses() {
    return this.prisma.warehouse.findMany({
      include: {
        project: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // =====================
  // STOCKS
  // =====================
  async getWarehouseStock(warehouseId: string) {
    return this.prisma.inventoryStock.findMany({
      where: { warehouseId },
      include: {
        material: true,
      },
    });
  }

  // =====================
  // TRANSACTIONS
  // =====================

  // RECEIPT (IN)
  async recordReceipt(data: any) {
    const { warehouseId, materialId, poId, remarks, createdBy } = data;
    const quantity = Number(data.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0)
      throw new BadRequestException('كمية الاستلام يجب أن تكون أكبر من صفر.');

    return this.prisma.$transaction(async (tx) => {
      const warehouse = await tx.warehouse.findUnique({ where: { id: warehouseId } });
      if (!warehouse || !warehouse.isActive)
        throw new BadRequestException('المستودع غير موجود أو غير نشط.');

      if (poId) {
        const po = await tx.purchaseOrder.findUnique({
          where: { id: poId }, include: { items: true },
        });
        if (!po || po.status !== 'APPROVED')
          throw new BadRequestException('الاستلام متاح لأوامر الشراء المعتمدة غير المكتملة فقط.');
        if (warehouse.projectId && warehouse.projectId !== po.projectId)
          throw new BadRequestException('المستودع مرتبط بمشروع مختلف عن أمر الشراء.');
        const required = po.items.filter(item => item.materialId === materialId)
          .reduce((sum, item) => sum + item.quantity, 0);
        if (required <= 0)
          throw new BadRequestException('هذه المادة غير موجودة في أمر الشراء المحدد.');
        const received = await tx.materialTransaction.aggregate({
          where: { poId, materialId, type: 'RECEIPT' }, _sum: { quantity: true },
        });
        const remaining = required - Number(received._sum.quantity ?? 0);
        if (quantity - remaining > 1e-8)
          throw new BadRequestException(`الكمية المتبقية للاستلام: ${remaining}.`);
      }
      const count = await tx.materialTransaction.count({ where: { type: 'RECEIPT' } });
      const referenceNo = `GRN-${new Date().getFullYear()}-${String(count + 1).padStart(4, '0')}`;
      const trx = await tx.materialTransaction.create({
        data: { referenceNo, type: 'RECEIPT', warehouseId, materialId, quantity, poId, remarks, createdBy },
      });
      await tx.inventoryStock.upsert({
        where: { warehouseId_materialId: { warehouseId, materialId } },
        update: { quantity: { increment: quantity } },
        create: { warehouseId, materialId, quantity },
      });
      if (poId) {
        const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId } });
        const required = new Map<string, number>();
        for (const item of items) required.set(item.materialId, (required.get(item.materialId) || 0) + item.quantity);
        let complete = required.size > 0;
        for (const [id, qty] of required) {
          const received = await tx.materialTransaction.aggregate({
            where: { poId, materialId: id, type: 'RECEIPT' }, _sum: { quantity: true },
          });
          if (Number(received._sum.quantity ?? 0) < qty - 1e-8) complete = false;
        }
        if (complete) await tx.purchaseOrder.update({ where: { id: poId }, data: { status: 'COMPLETED' } });
      }
      return trx;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  // ISSUE (OUT)
  async recordIssue(data: any) {
    const { warehouseId, materialId, boqItemId, projectId, remarks, createdBy } = data;
    const quantity = Number(data.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0)
      throw new BadRequestException('كمية الصرف يجب أن تكون أكبر من صفر.');
    return this.prisma.$transaction(async (tx) => {
      const warehouse = await tx.warehouse.findUnique({ where: { id: warehouseId } });
      if (!warehouse || !warehouse.isActive)
        throw new BadRequestException('المستودع غير موجود أو غير نشط.');
      const boq = boqItemId ? await tx.bOQItem.findUnique({ where: { id: boqItemId } }) : null;
      if (boqItemId && !boq) throw new BadRequestException('بند الأعمال غير موجود.');
      if (warehouse.projectId && boq && warehouse.projectId !== boq.projectId)
        throw new BadRequestException('بند الأعمال لا يتبع مشروع المستودع.');
      if (projectId && projectId !== (boq?.projectId || warehouse.projectId))
        throw new BadRequestException('حدد بند أعمال من المشروع عند الصرف من مستودع عام، أو اختر مستودع المشروع.');
      const updated = await tx.inventoryStock.updateMany({
        where: { warehouseId, materialId, quantity: { gte: quantity } },
        data: { quantity: { decrement: quantity } },
      });
      if (updated.count !== 1)
        throw new BadRequestException('رصيد المادة في هذا المستودع غير كافٍ لصرف هذه الكمية.');
      const count = await tx.materialTransaction.count({ where: { type: 'ISSUE' } });
      const referenceNo = `MIS-${new Date().getFullYear()}-${String(count + 1).padStart(4, '0')}`;
      return tx.materialTransaction.create({
        data: { referenceNo, type: 'ISSUE', warehouseId, materialId, quantity: -quantity, boqItemId, remarks, createdBy },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async getTransactions(warehouseId?: string) {
    const whereClause = warehouseId ? { warehouseId } : {};
    return this.prisma.materialTransaction.findMany({
      where: whereClause,
      include: {
        warehouse: { select: { name: true } },
        material: { select: { code: true, name: true, unit: true } },
        po: { select: { poNumber: true } },
        boqItem: { select: { description: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}
