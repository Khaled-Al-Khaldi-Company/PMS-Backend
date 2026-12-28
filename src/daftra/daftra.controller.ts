import { Controller, Post, Get, Param, UseGuards, Body, Req, Query } from '@nestjs/common';
import { DaftraService } from './daftra.service';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Permissions } from '../auth/permissions.decorator';

@Controller('v1/integration/daftra')
export class DaftraController {
  constructor(private readonly daftraService: DaftraService) {}

  @UseGuards(AuthGuard('jwt'), PermissionsGuard)
  @Permissions('PO_APPROVE')
  @Get('test-po')
  testPo() {
    return this.daftraService.testPo();
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('reconciliation/:projectId')
  reconcile(@Param('projectId') projectId: string, @Query('page') page: string, @Req() req: any) {
    return this.daftraService.projectReconciliation(projectId, req.user, page);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('sync/cost-centers')
  syncCostCenters() {
    return this.daftraService.syncCostCenters();
  }

  @UseGuards(AuthGuard('jwt'), PermissionsGuard)
  @Post('push-invoice/:invoiceId')
  @Permissions('INVOICE_APPROVE')
  pushInvoice(@Param('invoiceId') invoiceId: string) {
    return this.daftraService.pushInvoice(invoiceId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('clients')
  getClients() {
    return this.daftraService.getDaftraClients();
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('suppliers')
  getSuppliers() {
    return this.daftraService.getDaftraSuppliers();
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('pms-suppliers')
  getPmsSuppliers() {
    return this.daftraService.getPmsSuppliers();
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('link-supplier/:id')
  linkSupplier(@Param('id') id: string, @Body('daftraId') daftraId: string) {
    return this.daftraService.linkSupplier(id, daftraId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('pms-clients')
  getPmsClients() {
    return this.daftraService.getPmsClients();
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('link-client/:id')
  linkClient(@Param('id') id: string, @Body('daftraId') daftraId: string) {
    return this.daftraService.linkClient(id, daftraId);
  }

  // ── Cost Centers ─────────────────────────────────────────
  @UseGuards(AuthGuard('jwt'))
  @Get('cost-centers')
  getCostCenters() {
    return this.daftraService.getDaftraCostCenters();
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('pms-projects')
  getPmsProjects() {
    return this.daftraService.getPmsProjects();
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('link-project/:id')
  linkProject(
    @Param('id') id: string,
    @Body('daftraCostCenterId') daftraCostCenterId: string,
  ) {
    return this.daftraService.linkProject(id, daftraCostCenterId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('create-cost-center/:projectId')
  createAndLinkCostCenter(@Param('projectId') projectId: string) {
    return this.daftraService.createAndLinkCostCenter(projectId);
  }
}
