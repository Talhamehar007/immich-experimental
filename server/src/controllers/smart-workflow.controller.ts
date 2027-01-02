import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import {
  AssetSensitivityResponseDto,
  BulkSetAssetSensitivityDto,
  BulkSetAssetSensitivityResponseDto,
  SensitiveAssetsResponseDto,
  SetAssetSensitivityDto,
  SmartWorkflowCreateDto,
  SmartWorkflowListResponseDto,
  SmartWorkflowPreviewDto,
  SmartWorkflowPreviewResponseDto,
  SmartWorkflowResponseDto,
  SmartWorkflowRunResponseDto,
  SmartWorkflowUpdateDto,
} from 'src/dtos/smart-workflow.dto.js';
import { Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { SmartWorkflowService } from 'src/services/smart-workflow.service.js';
import { UUIDParamDto } from 'src/validation.js';

@ApiTags('Smart Workflows')
@Controller('smart-workflows')
export class SmartWorkflowController {
  constructor(private service: SmartWorkflowService) {}

  @Get()
  @Authenticated({ permission: Permission.WorkflowRead })
  @Endpoint({
    summary: 'List smart workflows',
    description: 'Retrieve all smart auto-album and automation workflows for the authenticated user.',
    history: HistoryBuilder.v3(),
  })
  listSmartWorkflows(@Auth() auth: AuthDto): Promise<SmartWorkflowListResponseDto> {
    return this.service.list(auth);
  }

  @Post()
  @Authenticated({ permission: Permission.WorkflowCreate })
  @Endpoint({
    summary: 'Create smart workflow',
    description: 'Create a smart auto-album or automation workflow rule.',
    history: HistoryBuilder.v3(),
  })
  createSmartWorkflow(@Auth() auth: AuthDto, @Body() dto: SmartWorkflowCreateDto): Promise<SmartWorkflowResponseDto> {
    return this.service.create(auth, dto);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.WorkflowRead })
  @Endpoint({
    summary: 'Preview smart workflow matches',
    description: 'Run a dry-run query across all user assets to preview matches and CLIP similarity scores.',
    history: HistoryBuilder.v3(),
  })
  previewSmartWorkflow(
    @Auth() auth: AuthDto,
    @Body() dto: SmartWorkflowPreviewDto,
  ): Promise<SmartWorkflowPreviewResponseDto> {
    return this.service.preview(auth, dto);
  }

  @Get('sensitive-assets')
  @Authenticated({ permission: Permission.AssetRead })
  @Endpoint({
    summary: 'List sensitive asset IDs',
    description: 'Retrieve IDs of all assets marked as sensitive / blurred thumbnail for the authenticated user.',
    history: HistoryBuilder.v3(),
  })
  getSensitiveAssets(@Auth() auth: AuthDto): Promise<SensitiveAssetsResponseDto> {
    return this.service.getSensitiveAssets(auth);
  }

  @Get('sensitive-assets/:id')
  @Authenticated({ permission: Permission.AssetRead })
  @Endpoint({
    summary: 'Get asset sensitivity status',
    description: 'Retrieve sensitivity state, manual override flag, and auto-detection metadata for an asset.',
    history: HistoryBuilder.v3(),
  })
  getAssetSensitivity(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
  ): Promise<AssetSensitivityResponseDto> {
    return this.service.getAssetSensitivity(auth, id);
  }

  @Put('sensitive-assets/:id')
  @Authenticated({ permission: Permission.AssetUpdate })
  @Endpoint({
    summary: 'Set asset sensitivity status',
    description: 'Manually mark or unmark an asset as sensitive / blurred thumbnail (sets manual override).',
    history: HistoryBuilder.v3(),
  })
  setAssetSensitivity(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: SetAssetSensitivityDto,
  ): Promise<AssetSensitivityResponseDto> {
    return this.service.setAssetSensitivity(auth, id, dto);
  }

  @Post('sensitive-assets/bulk')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AssetUpdate })
  @Endpoint({
    summary: 'Bulk set asset sensitivity status',
    description: 'Manually mark or unmark multiple assets as sensitive / blurred thumbnail.',
    history: HistoryBuilder.v3(),
  })
  bulkSetAssetSensitivity(
    @Auth() auth: AuthDto,
    @Body() dto: BulkSetAssetSensitivityDto,
  ): Promise<BulkSetAssetSensitivityResponseDto> {
    return this.service.bulkSetAssetSensitivity(auth, dto);
  }

  @Patch(':id')
  @Authenticated({ permission: Permission.WorkflowUpdate })
  @Endpoint({
    summary: 'Update smart workflow',
    description: 'Update an existing smart workflow rule.',
    history: HistoryBuilder.v3(),
  })
  updateSmartWorkflow(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: SmartWorkflowUpdateDto,
  ): Promise<SmartWorkflowResponseDto> {
    return this.service.update(auth, id, dto);
  }

  @Delete(':id')
  @Authenticated({ permission: Permission.WorkflowDelete })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Delete smart workflow',
    description: 'Delete a smart workflow rule.',
    history: HistoryBuilder.v3(),
  })
  deleteSmartWorkflow(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<void> {
    return this.service.delete(auth, id);
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.WorkflowUpdate })
  @Endpoint({
    summary: 'Run smart workflow on all assets',
    description: 'Evaluate a saved smart workflow across all user assets in a single database query and apply actions.',
    history: HistoryBuilder.v3(),
  })
  runSmartWorkflow(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<SmartWorkflowRunResponseDto> {
    return this.service.run(auth, id);
  }
}
