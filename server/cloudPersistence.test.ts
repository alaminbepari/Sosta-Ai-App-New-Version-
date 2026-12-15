import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('Cloud Persistence Snapshot & Restore', () => {
  it('hydrates a fresh wiped SQLite database from Firestore snapshot without treating startup hydration as local admin edit', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sostaai-cloud-persist-'));
    const tempDb = path.join(tmpDir, 'test.db');

    const script = `
      import assert from 'node:assert/strict';
      import { initDatabase, markLocalAdminModified, saveManualPaymentConfig, db } from './server/db';
      import {
        exportAdminCloudSnapshot,
        hasLocalAdminModifications,
        restoreFromCloudSnapshot,
      } from './server/cloudPersistence';

      initDatabase();

      // 1. Fresh DB must NOT be marked as locally modified by admin yet
      const initialState = hasLocalAdminModifications();
      assert.equal(initialState.hasLocalAdminChanges, false);

      // 2. Startup-style restore from cloud backup (simulating container reset + Firestore hydration)
      const nowIso = new Date().toISOString();
      const cloudRes = restoreFromCloudSnapshot(
        {
          cloudUpdatedAt: nowIso,
          settings: {
            siteName: 'SostaAI Pro Cloud',
            maintenanceMode: true,
            maintenanceMessage: 'Upgrading clusters',
            openrouterProfitMarginPercent: 42,
            smartBrainMode: 'cross_provider',
            globalSystemPrompt: 'Always reply crisply.',
            guestChatEnabled: false,
            guestChatLimit: 2,
            fileStudioConfig: {
              enabled: true,
              modelId: 'mdl-cloud-test',
              imageMode: 'hybrid',
              enableFreeKeylessImage: false,
              enableBuiltInDesignEngine: true,
              enablePaidImageApi: false,
              enabledFormats: ['pdf', 'docx', 'image'],
              fileCreditCost: 3,
              imageCreditCost: 5,
              maxDailyGenerations: 25,
              allowedPlanSlugs: ['free'],
            },
          },
          catalog: {
            providers: [
              {
                id: 'prov-custom-test',
                slug: 'customtest',
                name: 'Custom Test',
                baseUrl: 'https://api.example.com/v1',
                envKeyName: 'CUSTOM_TEST_KEY',
                isActive: true,
                timeoutMs: 45000,
                maxRetries: 2,
                rateLimitRpm: 120,
                updatedAt: nowIso,
              },
            ],
            plans: [
              {
                id: 'plan-free',
                slug: 'free',
                name: 'Free Starter',
                targetAudience: 'Everyone',
                monthlyPriceUsd: 0,
                yearlyPriceUsd: 0,
                monthlyCredits: 200000,
                allowedModelIds: ['*'],
                maxInputTokens: 32000,
                maxOutputTokens: 4096,
                maxFileSizeMb: 10,
                dailyRequestLimit: 25,
                quotaLimits: {
                  dailyTotalChatLimit: 25,
                  weeklyTotalChatLimit: 120,
                  dailyImageLimit: 2,
                  weeklyImageLimit: 10,
                  dailyVideoLimit: 0,
                  weeklyVideoLimit: 0,
                  dailyAudioLimit: 5,
                  weeklyAudioLimit: 20,
                  dailyMcpLimit: 5,
                  weeklyMcpLimit: 20,
                  dailyMotionLimit: 0,
                  weeklyMotionLimit: 0,
                },
                features: ['Cloud Restored Plan'],
                tierLevel: 0,
                isActive: true,
                updatedAt: nowIso,
              },
            ],
            models: [
              {
                id: 'mdl-cloud-test',
                providerId: 'prov-openrouter',
                modelKey: 'openai/gpt-cloud-test',
                displayName: 'Cloud Test Model',
                description: 'Restored from Firestore',
                capabilities: ['chat', 'coding'],
                creditCostBase: 1,
                creditCostPer1kTokens: 50,
                providerInputCostPer1m: 0.2,
                providerOutputCostPer1m: 0.8,
                maxInputTokens: 128000,
                maxOutputTokens: 8192,
                minPlanTier: 0,
                isActive: true,
                assignedFamilyId: 'chatgpt',
                logoUrl: null,
                updatedAt: nowIso,
              },
            ],
          },
          payments: {
            manualPayment: {
              enabled: true,
              bkashEnabled: true,
              bkashNumber: '01711223344',
              bkashAccountType: 'merchant',
              nagadEnabled: true,
              nagadNumber: '01811223344',
              nagadAccountType: 'personal',
              bdtRate: 125,
              instructions: 'Send money and verify.',
            },
            automatedGateways: {
              stripe: true,
              sslcommerz: false,
              bkash: true,
            },
          },
          security: {
            adminPortalPath: '/vault-portal-99',
            adminGoogleOnly: true,
          },
          mcpServers: [
            {
              id: 'mcp-global-custom1',
              name: 'Cloud MCP Connector',
              description: 'Synced MCP server',
              connectorType: 'remote_http',
              endpointUrl: 'https://mcp.example.com/sse',
              authHeaderName: 'Authorization',
              isEnabled: true,
              isVerified: true,
              allowedPlanSlugs: ['free'],
              discoveredTools: [{ name: 'search_docs', description: 'Search' }],
              lastStatus: 'connected',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
          ],
          accounts: {
            users: [
              {
                id: 'usr-restored-1',
                email: 'member@example.com',
                name: 'Restored Member',
                role: 'user',
                status: 'active',
                creditsBalance: 999999,
                planId: 'plan-free',
                billingCycle: 'monthly',
                cycleRenewsAt: nowIso,
                defaultModelId: 'mdl-cloud-test',
                phone: '01711223344',
                totpEnabled: false,
                hasPassword: false,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
            ],
            subscriptions: [],
            payments: [],
          },
        },
        { onlyIfLocalUnmodified: true, markAsLocalModified: false }
      );

      assert.equal(cloudRes.restored, true);
      assert.ok(cloudRes.sections.includes('settings'));
      assert.ok(cloudRes.sections.includes('catalog'));
      assert.ok(cloudRes.sections.includes('payments'));
      assert.ok(cloudRes.sections.includes('security'));
      assert.ok(cloudRes.sections.includes('mcpServers'));
      assert.ok(cloudRes.sections.includes('accounts'));

      // Startup hydration must keep hasLocalAdminChanges = false until adminVault or an actual admin edit marks it
      assert.equal(hasLocalAdminModifications().hasLocalAdminChanges, false);

      const exported = exportAdminCloudSnapshot();
      assert.equal(exported.settings.siteName, 'SostaAI Pro Cloud');
      assert.equal(exported.settings.maintenanceMode, true);
      assert.equal(exported.settings.openrouterProfitMarginPercent, 42);
      assert.equal(exported.settings.smartBrainMode, 'cross_provider');
      assert.equal(exported.settings.fileStudioConfig?.imageMode, 'hybrid');
      assert.equal(exported.settings.fileStudioConfig?.fileCreditCost, 3);
      assert.equal(exported.payments.manualPayment.bkashNumber, '01711223344');
      assert.equal(exported.payments.manualPayment.bdtRate, 125);
      assert.equal(exported.payments.automatedGateways.stripe, true);
      assert.equal(exported.security.adminPortalPath, '/vault-portal-99');
      assert.equal(exported.security.adminGoogleOnly, true);
      assert.ok(exported.catalog.models.some((m) => m.id === 'mdl-cloud-test'));
      assert.ok(exported.mcpServers.some((s) => s.id === 'mcp-global-custom1'));
      assert.ok(exported.accounts.users.some((u) => u.email === 'member@example.com' && u.creditsBalance === 999999));

      // 3. Once admin modifies locally, stale older cloud backup must NOT overwrite newer local change
      saveManualPaymentConfig({
        ...exported.payments.manualPayment,
        bkashNumber: '01900000000',
      });
      markLocalAdminModified();
      assert.equal(hasLocalAdminModifications().hasLocalAdminChanges, true);

      const staleAttempt = restoreFromCloudSnapshot(
        {
          cloudUpdatedAt: new Date(Date.now() - 60_000).toISOString(),
          payments: {
            manualPayment: {
              ...exported.payments.manualPayment,
              bkashNumber: '01711223344',
            },
          },
        },
        { onlyIfLocalUnmodified: true, markAsLocalModified: false }
      );
      assert.equal(staleAttempt.restored, false);
      assert.equal(exportAdminCloudSnapshot().payments.manualPayment.bkashNumber, '01900000000');

      db.close();
    `;

    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_PATH: tempDb },
          stdio: 'pipe',
        }
      );
    } catch (err) {
      const execErr = err as { stderr?: Buffer; stdout?: Buffer };
      assert.fail(
        `Isolated cloud persistence test failed:\n${execErr.stderr?.toString() || ''}\n${execErr.stdout?.toString() || ''}`
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
