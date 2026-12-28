import { Controller, Get, UseGuards } from '@nestjs/common';
import { AppService } from './app.service';
import { PrismaService } from './prisma/prisma.service';
import { AuthGuard } from '@nestjs/passport';
import { calculateFinancialPosition, purchaseFinancialInclude } from './common/financial-position';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService, // Inject Prisma to aggregate stats
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('v1/dashboard/stats')
  async getDashboardStats() {
    const totalProjects = await this.prisma.project.count();

    // Invoices (Revenues & Subcontractor costs)
    const invoices = await this.prisma.invoice.findMany({
      include: { project: true, contract: true },
      orderBy: { issueDate: 'desc' },
    });

    // Purchases (Material Costs)
    const purchases = await this.prisma.purchaseOrder.findMany({
      include: purchaseFinancialInclude,
      orderBy: { issueDate: 'desc' },
    });

    // Petty Cash & Expenses
    const expenses = await this.prisma.expense.findMany({
      orderBy: { date: 'desc' },
    });

    const financialPosition = calculateFinancialPosition(invoices, purchases, expenses);
    const certifiedRevenue = financialPosition.actualRevenue;
    const totalCosts = financialPosition.actualCost;
    const totalSubcontractors = await this.prisma.supplier.count();

    // Use year/month as the key, not a month name that repeats each year.
    const chartData = Array.from({ length: 6 }, (_, index) => {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
      const within = (date: Date) => date >= start && date < end;
      const month = calculateFinancialPosition(
        invoices.filter(i => within(i.issueDate)),
        purchases,
        expenses.filter(e => within(e.date)),
        { from: start, until: end },
      );
      return {
        month: start.toLocaleString('ar-SA', { month: 'short', year: 'numeric', calendar: 'gregory' }),
        revenue: month.actualRevenue,
        cost: month.actualCost,
      };
    });

    // Recent Activities (latest 6 mixed from invoices and POs)
    const allActivities = [
      ...invoices.map((inv) => ({
        id: inv.id,
        type:
          inv.contract?.type === 'MAIN_CONTRACT' ? 'REVENUE' : 'SUBCONTRACT',
        title: `مستخلص رقم #${inv.invoiceNumber}`,
        subtitle: `مشروع ${inv.project?.name || 'غير محدد'} - ${new Date(inv.issueDate).toLocaleDateString('ar-SA')}`,
        status: inv.status,
        date: new Date(inv.issueDate),
      })),
      ...purchases.map((po) => ({
        id: po.id,
        type: 'PURCHASE',
        title: `أمر شراء مواد #${po.poNumber}`,
        subtitle: `بتاريخ ${new Date(po.issueDate).toLocaleDateString('ar-SA')}`,
        status: po.status,
        date: new Date(po.issueDate),
      })),
      ...expenses.map((exp) => ({
        id: exp.id,
        type: 'SUBCONTRACT', // Using standard cost icon styling
        title: `مصروفات نثرية`,
        subtitle: `${exp.description} بمبلغ ${exp.amount} ريال`,
        status: exp.status,
        date: new Date(exp.date),
      })),
    ]
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, 6);

    return {
      totalProjects,
      certifiedValue: certifiedRevenue,
      totalCosts,
      profitMargin: financialPosition.profitMargin,
      financialPosition,
      totalSubcontractors,
      chartData,
      recentActivities: allActivities,
    };
  }
}
