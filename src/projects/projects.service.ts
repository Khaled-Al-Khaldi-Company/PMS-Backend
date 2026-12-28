import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Project } from '@prisma/client';
import { getViewableProjects } from '../common/permissions-helper';
import { calculateFinancialPosition, margin, purchaseFinancialInclude } from '../common/financial-position';

@Injectable()
export class ProjectsService {
  constructor(private prisma: PrismaService) {}

  async create(data: Prisma.ProjectCreateInput): Promise<Project> {
    return this.prisma.project.create({ data });
  }

  async findAll(user?: any): Promise<Project[]> {
    const viewableProjects = getViewableProjects(user);
    const where: any = {};
    if (viewableProjects !== null) {
      if (viewableProjects.length > 0) {
        where.OR = [
          { id: { in: viewableProjects } },
          { managerId: user.userId },
        ];
      } else if (user?.userId) {
        where.managerId = user.userId;
      }
    }
    return this.prisma.project.findMany({
      where,
      include: {
        manager: {
          select: { id: true, firstName: true, lastName: true },
        },
        contracts: {
          where: { type: 'MAIN_CONTRACT' },
        },
      },
    });
  }

  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        boqItems: true,
        activities: true,
        client: true,
        contracts: {
          include: { subcontractor: true },
        },
        manager: { select: { id: true, firstName: true, lastName: true } },
        purchaseOrders: { include: purchaseFinancialInclude },
        expenses: true,
        dailyReports: { include: { labors: true, equipments: true } },
        invoices: {
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            grossAmount: true,
            netAmount: true,
            taxAmount: true,
            retentionAmount: true,
            issueDate: true,
            contractId: true,
            contract: { select: { type: true } },
            paidAmount: true,
            paymentStatus: true,
          },
        },
      },
    });
    if (!project)
      throw new NotFoundException(`Project with ID ${id} not found`);
    return {
      ...project,
      financialPosition: calculateFinancialPosition(project.invoices, project.purchaseOrders, project.expenses),
    };
  }

  async update(id: string, data: Prisma.ProjectUpdateInput): Promise<Project> {
    return this.prisma.project.update({
      where: { id },
      data,
    });
  }

  async remove(id: string): Promise<Project> {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        contracts: true,
        invoices: true,
        purchaseOrders: { include: purchaseFinancialInclude },
      },
    });

    if (!project) throw new NotFoundException('Project not found');

    if (project.invoices.length > 0) {
      throw new BadRequestException(
        'لا يمكن حذف المشروع لوجود مستخلصات (Invoices) مرتبطة به.',
      );
    }
    if (project.contracts.length > 0) {
      throw new BadRequestException(
        'لا يمكن حذف المشروع لوجود عقود (Contracts) مرتبطة به.',
      );
    }
    if (project.purchaseOrders.length > 0) {
      throw new BadRequestException(
        'لا يمكن حذف المشروع لوجود أوامر شراء (Purchase Orders) مرتبطة به.',
      );
    }

    // Revert linked quotation to DRAFT and clear link if it exists
    await this.prisma.quotation.updateMany({
      where: { projectId: id },
      data: {
        projectId: null,
        status: 'DRAFT',
      },
    });

    return this.prisma.project.delete({ where: { id } });
  }

  async getBudgetReport(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        boqItems: true,
        contracts: true,
        purchaseOrders: {
          include: { ...purchaseFinancialInclude, items: { include: { material: true } } },
        },
        invoices: {
          include: { details: true, contract: true },
        },
        expenses: true,
      },
    });

    if (!project) throw new NotFoundException('Project not found');

    const estimatedBudget = project.estimatedBudget || 0;
    const targetRevenue =
      project.targetRevenue ||
      project.contracts
        .filter((c) => c.type === 'MAIN_CONTRACT')
        .reduce((sum, c) => sum + c.totalValue, 0);

    const financialPosition = calculateFinancialPosition(project.invoices, project.purchaseOrders, project.expenses);
    const { poCost, subcontractorCosts, expensesCost, actualRevenue, actualCost: actualTotalCost } = financialPosition;
    const costVariance = estimatedBudget - actualTotalCost;
    const revenueVariance = targetRevenue - actualRevenue;

    return {
      project: { id: project.id, name: project.name, code: project.code },
      estimatedBudget,
      targetRevenue,
      financialPosition,
      actualTotalCost,
      actualRevenue,
      breakdown: { poCost, subcontractorCosts, expensesCost },
      variances: { costVariance, revenueVariance },
      boqAnalysis: project.boqItems.map((item) => ({
        id: item.id,
        itemCode: item.itemCode,
        description: item.description,
        estimatedUnitCost: item.estimatedUnitCost,
        estimatedTotalCost: item.estimatedTotalCost,
        unitPrice: item.unitPrice,
        totalValue: item.totalValue,
        executedQty: item.executedQty,
      })),
    };
  }

  async getGlobalDashboard(user?: any) {
    const canViewAll = user?.permissions?.includes('VIEW_ALL_RECORDS') || user?.role === 'Admin' || user?.role === 'System Admin';
    const where: any = {};
    if (!canViewAll && user?.userId) {
      where.managerId = user.userId;
    }
    const projects = await this.prisma.project.findMany({
      where,
      include: {
        contracts: true,
        purchaseOrders: { include: purchaseFinancialInclude },
        invoices: {
          include: { contract: true },
        },
        expenses: true,
      },
    });

    let totalTargetRevenue = 0;
    let totalEstimatedBudget = 0;
    let totalActualRevenue = 0;
    let totalActualCost = 0;

    let poCostTotal = 0;
    let subcontractorCostTotal = 0;
    let expensesCostTotal = 0;

    const projectSummaries = projects.map((project) => {
      const estimatedBudget = project.estimatedBudget || 0;
      const targetRevenue =
        project.targetRevenue ||
        project.contracts
          .filter((c) => c.type === 'MAIN_CONTRACT')
          .reduce((sum, c) => sum + c.totalValue, 0);

      const financialPosition = calculateFinancialPosition(project.invoices, project.purchaseOrders, project.expenses);
      const { poCost, subcontractorCosts, expensesCost, actualRevenue, actualCost } = financialPosition;

      totalTargetRevenue += targetRevenue;
      totalEstimatedBudget += estimatedBudget;
      totalActualRevenue += actualRevenue;
      totalActualCost += actualCost;

      poCostTotal += poCost;
      subcontractorCostTotal += subcontractorCosts;
      expensesCostTotal += expensesCost;

      return {
        id: project.id,
        name: project.name,
        code: project.code,
        status: project.status,
        targetRevenue,
        estimatedBudget,
        actualRevenue,
        actualCost,
        profitMargin: financialPosition.profitMargin,
        financialPosition,
      };
    });

    return {
      overview: {
        totalProjects: projects.length,
        totalTargetRevenue,
        totalEstimatedBudget,
        totalActualRevenue,
        totalActualCost,
        grossProfit: totalActualRevenue - totalActualCost,
        overallMargin: margin(totalActualRevenue, totalActualCost),
        openPurchaseCommitments: projectSummaries.reduce((sum, p) => sum + p.financialPosition.openPurchaseCommitments, 0),
        purchaseReviewCount: projectSummaries.reduce((sum, p) => sum + p.financialPosition.purchaseReviewCount, 0),
        recordedCollections: projectSummaries.reduce((sum, p) => sum + p.financialPosition.recordedCollections, 0),
        remainingCertifiedReceivable: projectSummaries.reduce((sum, p) => sum + p.financialPosition.remainingCertifiedReceivable, 0),
      },
      costBreakdown: {
        materials: poCostTotal,
        subcontractors: subcontractorCostTotal,
        expenses: expensesCostTotal,
      },
      projects: projectSummaries.sort(
        (a, b) => b.actualRevenue - a.actualRevenue,
      ),
    };
  }
}
