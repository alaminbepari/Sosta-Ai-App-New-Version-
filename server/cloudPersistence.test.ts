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

      await initDatabase();

      // 1. Fresh DB must NOT be marked as locally modified by admin yet
      const initialState = await hasLocalAdminModifications();
      assert.equal(initialState.hasLocalAdminChanges, false);

      // 2. Startup-style restore from cloud backup (simulating container reset + Firestore hydration)
      const nowIso = new Date().toISOString();
      const cloudRes = await restoreFromCloudSnapshot(
        {
          cloudUpdatedAt: nowIso,
          settings: {
            siteName: 'SostaAI Pro Cloud',
            maintenanceMode: true,
            maintenanceMessage: 'Upgrading clusters',
            openrouterProfitMarginPercent: 42,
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
      assert.equal((await hasLocalAdminModifications()).hasLocalAdminChanges, false);

      const exported = await exportAdminCloudSnapshot();
      assert.equal(exported.settings.siteName, 'SostaAI Pro Cloud');
      assert.equal(exported.settings.maintenanceMode, true);
      assert.equal(exported.settings.openrouterProfitMarginPercent, 42);
      assert.equal(exported.settings.fileStudioConfig?.imageMode, 'hybrid');
      assert.equal(exported.settings.fileStudioConfig?.fileCreditCost, 3);
      assert.equal(exported.payments.manualPayment.bkashNumber, '01711223344');
      assert.equal(exported.payments.manualPayment.bdtRate, 125);
      assert.equal(exported.security.adminPortalPath, '/vault-portal-99');
      assert.equal(exported.security.adminGoogleOnly, true);
      assert.ok(exported.catalog.models.some((m) => m.id === 'mdl-cloud-test'));
      assert.ok(exported.mcpServers.some((s) => s.id === 'mcp-global-custom1'));
      assert.ok(exported.accounts.users.some((u) => u.email === 'member@example.com' && u.creditsBalance === 999999));

      // 3. Once admin modifies locally, stale older cloud backup must NOT overwrite newer local change
      await saveManualPaymentConfig({
        ...exported.payments.manualPayment,
        bkashNumber: '01900000000',
      });
      await markLocalAdminModified();
      assert.equal((await hasLocalAdminModifications()).hasLocalAdminChanges, true);

      const staleAttempt = await restoreFromCloudSnapshot(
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
      assert.equal((await exportAdminCloudSnapshot()).payments.manualPayment.bkashNumber, '01900000000');

      if (typeof db.close === 'function') {
        await db.close();
      }
    `;

    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: '', DATABASE_PATH: tempDb, ENABLE_FIRESTORE_SYNC: 'true' },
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

  it('persists disabled providers, models, studios, and built-in MCP connectors across wiped DB restarts and builds valid Firestore REST commits', () => {
    const tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'sostaai-cloud-a-'));
    const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'sostaai-cloud-b-'));
    const dbPathA = path.join(tmpDirA, 'a.db');
    const dbPathB = path.join(tmpDirB, 'b.db');
    const snapshotFile = path.join(tmpDirA, 'snapshot.json');

    const scriptA = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import {
        db,
        initDatabase,
        markLocalAdminModified,
        saveMcpGlobalConfig,
        saveProviderFamilyVisibility,
        saveTrioAgentConfig,
        saveVisualBrowserConfig,
        saveMotionVideoConfig,
        saveFileStudioConfig,
        getMcpGlobalConfig,
      } from './server/db';
      import {
        buildFirestoreAdminCommitWrites,
        encodeFirestoreValue,
        exportAdminCloudSnapshot,
        hasLocalAdminModifications,
      } from './server/cloudPersistence';

      await initDatabase();

      // Verify restore_cloud_backup log alone does NOT mark DB as locally modified
      const adminRow = await db.prepare(\`SELECT id FROM users WHERE role = 'admin' LIMIT 1\`).get();
      if (adminRow?.id) {
        await db.prepare(\`
          INSERT INTO admin_activity_logs (id, admin_user_id, action, target_type, target_id, details_json, created_at)
          VALUES ('log-restore-only', ?, 'restore_cloud_backup', 'cloud', 'cloud', '{}', ?)
        \`).run(adminRow.id, new Date().toISOString());
      }
      assert.equal((await hasLocalAdminModifications()).hasLocalAdminChanges, false);

      // Admin disables a provider, models, provider family, Trio Agent, Visual Browser, Motion Video, File Studio, and built-in MCP connectors
      await db.prepare(\`UPDATE ai_providers SET is_active = 0 WHERE id = 'prov-openrouter'\`).run();
      await db.prepare(\`UPDATE ai_models SET is_active = 0 WHERE id IN ('mdl-or-gpt6-luna', 'mdl-or-claude-sonnet')\`).run();
      await saveProviderFamilyVisibility({ claude: false, grok: false });

      await saveTrioAgentConfig({
        enabled: false,
        allowGuests: false,
        activationMode: 'code_studio_heavy_only',
        slots: {
          architect: { enabled: false, modelId: 'auto', roleLabel: 'Architect' },
          builder: { enabled: true, modelId: 'auto', roleLabel: 'Builder' },
          reviewer: { enabled: false, modelId: 'auto', roleLabel: 'Reviewer' },
        },
        planPolicies: {},
      });

      await saveVisualBrowserConfig({
        enabled: false,
        allowGuests: false,
        maxChecksPerTurn: 2,
        allowedPlanSlugs: ['enterprise'],
      });

      await saveMotionVideoConfig({
        enabled: false,
        scriptModelId: 'auto',
        storyboardModelId: 'auto',
        renderCodeModelId: 'auto',
        voiceoverEnabled: false,
        voiceProvider: 'cartesia',
        defaultVoiceName: 'alloy',
        fallbackToAutoIfUnavailable: false,
        allowedPlanSlugs: ['pro'],
        enabledModelIds: ['__none__'],
        planModelIds: {},
      });

      await saveFileStudioConfig({
        enabled: false,
        modelId: 'auto',
        imageMode: 'builtin_only',
        enableFreeKeylessImage: false,
        enableBuiltInDesignEngine: true,
        enablePaidImageApi: false,
        enabledFormats: ['pdf'],
        fileCreditCost: 4,
        imageCreditCost: 8,
        maxDailyGenerations: 10,
        allowedPlanSlugs: ['__none__'],
      });

      const currentMcp = await getMcpGlobalConfig();
      await saveMcpGlobalConfig({
        ...currentMcp,
        enabled: false,
        allowCustomUserServers: false,
        maxCustomServersPerUser: 2,
        maxToolCallsPerTurn: 3,
      });

      // Disable a built-in global MCP connector and restrict its plans
      await db.prepare(\`
        UPDATE mcp_servers
        SET is_enabled = 0, allowed_plan_slugs_json = '["pro","enterprise"]'
        WHERE id = 'mcp-builtin-web'
      \`).run();

      // Verify normalizeMcpGlobalConfig kept only core keys in SQLite JSON
      const reloadedMcp = await getMcpGlobalConfig();
      assert.equal(reloadedMcp.enabled, false);
      assert.equal('builtinConnectorStates' in reloadedMcp, false);

      await markLocalAdminModified();
      assert.equal((await hasLocalAdminModifications()).hasLocalAdminChanges, true);

      const snapshot = await exportAdminCloudSnapshot();
      assert.ok(snapshot.settings.mcpGlobalConfig.builtinConnectorStates?.['mcp-builtin-web']);
      assert.equal(
        snapshot.settings.mcpGlobalConfig.builtinConnectorStates['mcp-builtin-web'].isEnabled,
        false
      );
      assert.deepEqual(
        snapshot.settings.mcpGlobalConfig.builtinConnectorStates['mcp-builtin-web'].allowedPlanSlugs,
        ['pro', 'enterprise']
      );

      // Verify REST commit payload structure & firestore.rules constraints
      assert.deepEqual(encodeFirestoreValue({ ok: true, count: 42, ratio: 1.5, items: ['a', null] }), {
        mapValue: {
          fields: {
            ok: { booleanValue: true },
            count: { integerValue: '42' },
            ratio: { doubleValue: 1.5 },
            items: { arrayValue: { values: [{ stringValue: 'a' }, { nullValue: null }] } },
          },
        },
      });

      const writes = buildFirestoreAdminCommitWrites({
        projectId: 'peak-helper-ldrm3',
        databaseId: 'ai-studio-db',
        snapshot,
        updatedBy: 'shuvoniloy7@gmail.com',
      });
      assert.equal(writes.length, 7);
      assert.equal(
        writes[0].update.name,
        'projects/peak-helper-ldrm3/databases/ai-studio-db/documents/appConfig/settings'
      );
      assert.equal(
        writes[6].update.name,
        'projects/peak-helper-ldrm3/databases/ai-studio-db/documents/adminVault/usage'
      );
      assert.equal(writes[0].updateTransforms[0].setToServerValue, 'REQUEST_TIME');
      const settingsFieldKeys = Object.keys(writes[0].update.fields);
      assert.ok(settingsFieldKeys.includes('trioAgentConfig'));
      assert.ok(settingsFieldKeys.includes('motionVideoConfig'));
      assert.ok(settingsFieldKeys.includes('fileStudioConfig'));
      assert.ok(settingsFieldKeys.includes('mcpGlobalConfig'));
      const mcpConfigFields = writes[0].update.fields.mcpGlobalConfig?.mapValue?.fields || {};
      assert.ok(Object.keys(mcpConfigFields).length <= 20);
      assert.ok(mcpConfigFields.builtinConnectorStates);

      fs.writeFileSync(${JSON.stringify(snapshotFile)}, JSON.stringify(snapshot), 'utf8');
      if (typeof db.close === 'function') {
        await db.close();
      }
    `;

    const scriptB = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import {
        initDatabase,
        getTrioAgentConfig,
        getVisualBrowserConfig,
        getMotionVideoConfig,
        getFileStudioConfig,
        getMcpGlobalConfig,
        getProviderFamilyVisibility,
        db,
      } from './server/db';
      import { exportAdminCloudSnapshot, restoreFromCloudSnapshot } from './server/cloudPersistence';

      // Brand-new SQLite DB (simulating fresh publish container)
      await initDatabase();
      const snapshot = JSON.parse(fs.readFileSync(${JSON.stringify(snapshotFile)}, 'utf8'));

      // Startup hydration only receives public settings + catalog (before admin visits Admin Panel)
      const publicHydration = await restoreFromCloudSnapshot(
        {
          cloudUpdatedAt: snapshot.exportedAt,
          settings: snapshot.settings,
          catalog: snapshot.catalog,
        },
        { onlyIfLocalUnmodified: true, markAsLocalModified: false }
      );
      assert.equal(publicHydration.restored, true);

      // Verify EVERY disabled toggle survived into the fresh DB!
      const provRow = await db.prepare(\`SELECT is_active FROM ai_providers WHERE id = 'prov-openrouter'\`).get();
      assert.equal(provRow?.is_active, 0);

      const mdlRow = await db.prepare(\`SELECT is_active FROM ai_models WHERE id = 'mdl-or-gpt6-luna'\`).get();
      assert.equal(mdlRow?.is_active, 0);

      const famVis = await getProviderFamilyVisibility();
      assert.equal(famVis.claude, false);
      assert.equal(famVis.grok, false);

      assert.equal((await getTrioAgentConfig()).enabled, false);
      assert.equal((await getTrioAgentConfig()).activationMode, 'code_studio_heavy_only');
      assert.equal((await getVisualBrowserConfig()).enabled, false);
      assert.equal((await getMotionVideoConfig()).enabled, false);
      assert.equal((await getMotionVideoConfig()).voiceoverEnabled, false);
      assert.equal((await getFileStudioConfig()).enabled, false);
      assert.deepEqual((await getFileStudioConfig()).enabledFormats, ['pdf']);
      assert.equal((await getMcpGlobalConfig()).enabled, false);
      assert.equal((await getMcpGlobalConfig()).allowCustomUserServers, false);

      // Built-in MCP connector state must ALREADY be restored even from public appConfig/settings hydration!
      const builtinWeb = await db
        .prepare(\`SELECT is_enabled, allowed_plan_slugs_json FROM mcp_servers WHERE id = 'mcp-builtin-web'\`)
        .get();
      assert.equal(builtinWeb?.is_enabled, 0);
      assert.deepEqual(JSON.parse(builtinWeb?.allowed_plan_slugs_json || '[]'), ['pro', 'enterprise']);

      const reExport = await exportAdminCloudSnapshot();
      assert.equal(reExport.settings.trioAgentConfig.enabled, false);
      assert.equal(reExport.settings.motionVideoConfig.enabled, false);
      assert.equal(reExport.settings.fileStudioConfig?.enabled, false);
      assert.equal(reExport.settings.mcpGlobalConfig.enabled, false);
      if (typeof db.close === 'function') {
        await db.close();
      }
    `;

    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', scriptA],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: '', DATABASE_PATH: dbPathA, ENABLE_FIRESTORE_SYNC: 'true' },
          stdio: 'pipe',
        }
      );
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', scriptB],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: '', DATABASE_PATH: dbPathB, ENABLE_FIRESTORE_SYNC: 'true' },
          stdio: 'pipe',
        }
      );
    } catch (err) {
      const execErr = err as { stderr?: Buffer; stdout?: Buffer };
      assert.fail(
        `Disabled settings round-trip test failed:\n${execErr.stderr?.toString() || ''}\n${execErr.stdout?.toString() || ''}`
      );
    } finally {
      fs.rmSync(tmpDirA, { recursive: true, force: true });
      fs.rmSync(tmpDirB, { recursive: true, force: true });
    }
  });

  it('preserves signed-up Gmail users, deleted exclusions, token counts, API costs, provider breakdowns, and transactions across fresh DB wipes', () => {
    const tmpDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'sostaai-usage-a-'));
    const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'sostaai-usage-b-'));
    const dbPathA = path.join(tmpDirA, 'zelora.db');
    const dbPathB = path.join(tmpDirB, 'zelora.db');
    const snapshotFile = path.join(tmpDirA, 'snapshot.json');

    const scriptA = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import {
        initDatabase,
        recordDeletedUserEmail,
        db,
      } from './server/db';
      import { exportAdminCloudSnapshot, buildFirestoreAdminCommitWrites } from './server/cloudPersistence';

      await initDatabase();
      const nowIso = new Date().toISOString();
      const laterIso = new Date(Date.now() + 30 * 86400000).toISOString();

      // Seed admin + 2 Gmail users
      await db.prepare(\`
        INSERT INTO users (
          id, email, password_hash, name, role, status, credits_balance, plan_id,
          billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
        ) VALUES
        ('usr-admin-1', 'shuvoniloy7@gmail.com', '', 'Owner Admin', 'admin', 'active', 999999, 'plan-business', 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?),
        ('usr-gmail-1', 'alice.gmail@gmail.com', '', 'Alice Gmail', 'user', 'active', 425000, 'plan-pro', 'yearly', ?, 'mdl-or-gpt6-luna', ?, ?),
        ('usr-gmail-2', 'bob.gmail@gmail.com', '', 'Bob Gmail', 'user', 'active', 120000, 'plan-free', 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?)
      \`).run(laterIso, nowIso, nowIso, laterIso, nowIso, nowIso, laterIso, nowIso, nowIso);

      // Record a deleted user email so it never resurrects from stale profileOnly docs
      await recordDeletedUserEmail('deleted.user@gmail.com');

      // Seed subscription & payment for Alice
      await db.prepare(\`
        INSERT INTO subscriptions (id, user_id, plan_id, billing_cycle, status, gateway, current_period_start, current_period_end, created_at, updated_at)
        VALUES ('sub-alice-1', 'usr-gmail-1', 'plan-pro', 'yearly', 'active', 'bkash', ?, ?, ?, ?)
      \`).run(nowIso, laterIso, nowIso, nowIso);
      await db.prepare(\`
        INSERT INTO payments (id, user_id, plan_id, billing_cycle, amount_usd, currency, gateway, status, metadata_json, created_at, updated_at)
        VALUES ('pay-alice-1', 'usr-gmail-1', 'plan-pro', 'yearly', 149.0, 'USD', 'bkash', 'verified', '{}', ?, ?)
      \`).run(nowIso, nowIso);

      // Seed multi-provider usage logs (openai, anthropic, openrouter, gemini)
      await db.prepare(\`
        INSERT INTO usage_logs (
          id, user_id, conversation_id, model_id, provider_slug, mode,
          input_tokens, output_tokens, credits_used, estimated_cost_usd,
          latency_ms, status, error_message, quota_weight, is_trio, created_at
        ) VALUES
        ('usg-1', 'usr-gmail-1', NULL, 'mdl-or-gpt6-luna', 'openai', 'chat', 1200, 800, 2500, 0.045, 420, 'success', NULL, 1, 0, ?),
        ('usg-2', 'usr-gmail-1', NULL, 'mdl-or-gpt6-luna', 'anthropic', 'coding', 3000, 1500, 6200, 0.12, 890, 'success', NULL, 1, 0, ?),
        ('usg-3', 'usr-gmail-2', NULL, 'mdl-or-gpt6-luna', 'openrouter', 'image', 400, 0, 1500, 0.03, 1200, 'success', NULL, 1, 0, ?),
        ('usg-4', 'usr-admin-1', NULL, 'mdl-or-gpt6-luna', 'gemini', 'video', 250, 0, 5000, 0.25, 4100, 'success', NULL, 1, 0, ?)
      \`).run(nowIso, nowIso, nowIso, nowIso);

      // Seed credit transactions & overflow rollup bucket
      await db.prepare(\`
        INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
        VALUES
        ('tx-1', 'usr-gmail-1', -2500, 425000, 'usage', 'OpenAI chat turn', 'idk-1', ?),
        ('tx-2', 'usr-gmail-2', -1500, 120000, 'usage', 'OpenRouter image', 'idk-2', ?)
      \`).run(nowIso, nowIso);

      await db.prepare(\`
        INSERT INTO archived_usage_rollups (
          day, model_id, provider_slug, mode, requests, input_tokens, output_tokens, credits_used, estimated_cost_usd, latency_ms_sum
        ) VALUES ('2026-11-01', 'mdl-or-gpt6-luna', 'openai', 'chat', 10, 5000, 2500, 10000, 0.2, 4500)
      \`).run();

      const snapshot = await exportAdminCloudSnapshot();
      assert.equal(snapshot.accounts.users.length, 3);
      assert.deepEqual(snapshot.accounts.deletedUserEmails, ['deleted.user@gmail.com']);
      assert.equal(snapshot.usage.usageLogs.length, 4);
      assert.equal(snapshot.usage.creditTransactions.length, 2);
      assert.equal(snapshot.usage.usageRollups?.length, 1);

      const writes = buildFirestoreAdminCommitWrites({
        projectId: 'peak-helper-ldrm3',
        databaseId: 'ai-studio-db',
        snapshot,
        updatedBy: 'shuvoniloy7@gmail.com',
      });
      assert.equal(writes.length, 7);
      assert.equal(
        writes[0].update.name,
        'projects/peak-helper-ldrm3/databases/ai-studio-db/documents/appConfig/settings'
      );
      assert.equal(
        writes[6].update.name,
        'projects/peak-helper-ldrm3/databases/ai-studio-db/documents/adminVault/usage'
      );
      assert.ok(writes[5].update.fields.deletedUserEmails);
      assert.ok(writes[6].update.fields.usageLogs);
      assert.ok(writes[6].update.fields.creditTransactions);
      assert.ok(writes[6].update.fields.usageRollups);

      fs.writeFileSync(${JSON.stringify(snapshotFile)}, JSON.stringify(snapshot), 'utf8');
      if (typeof db.close === 'function') {
        await db.close();
      }
    `;

    const scriptB = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import {
        initDatabase,
        markLocalAdminModified,
        getDeletedUserEmails,
        db,
      } from './server/db';
      import { exportAdminCloudSnapshot, restoreFromCloudSnapshot } from './server/cloudPersistence';

      // Brand-new SQLite DB (simulating fresh publish container)
      await initDatabase();

      // Simulate admin already signed in fresh & toggled a local setting BEFORE cloud sync ran!
      const nowIso = new Date().toISOString();
      const laterIso = new Date(Date.now() + 30 * 86400000).toISOString();
      await db.prepare(\`
        INSERT INTO users (
          id, email, password_hash, name, role, status, credits_balance, plan_id,
          billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
        ) VALUES ('usr-new-admin', 'shuvoniloy7@gmail.com', '', 'Owner Admin', 'admin', 'active', 150000, 'plan-free', 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?)
      \`).run(laterIso, nowIso, nowIso);
      await markLocalAdminModified();

      const snapshot = JSON.parse(fs.readFileSync(${JSON.stringify(snapshotFile)}, 'utf8'));

      // Also simulate a newly-signed-in Gmail user discovered solely via Firestore /users/{uid} (profileOnly)
      // plus an accidentally stale deleted user profileOnly doc that MUST remain excluded!
      const augmentedAccounts = {
        ...snapshot.accounts,
        users: [
          ...snapshot.accounts.users,
          {
            id: 'usr-fb-charlie',
            email: 'charlie.gmail@gmail.com',
            name: 'Charlie Gmail',
            role: 'user',
            status: 'active',
            creditsBalance: 150000,
            planId: 'plan-free',
            billingCycle: 'monthly',
            cycleRenewsAt: laterIso,
            defaultModelId: 'mdl-or-gpt6-luna',
            phone: null,
            totpEnabled: false,
            hasPassword: false,
            createdAt: nowIso,
            updatedAt: nowIso,
            profileOnly: true,
          },
          {
            id: 'usr-fb-deleted',
            email: 'deleted.user@gmail.com',
            name: 'Deleted User',
            role: 'user',
            status: 'active',
            creditsBalance: 150000,
            planId: 'plan-free',
            billingCycle: 'monthly',
            cycleRenewsAt: laterIso,
            defaultModelId: 'mdl-or-gpt6-luna',
            phone: null,
            totpEnabled: false,
            hasPassword: false,
            createdAt: nowIso,
            updatedAt: nowIso,
            profileOnly: true,
          },
        ],
      };

      // Note: Even though markLocalAdminModified() is set, force: false MUST merge missing accounts & usage!
      const restoreRes = await restoreFromCloudSnapshot(
        {
          cloudUpdatedAt: new Date(Date.now() - 60000).toISOString(),
          settings: snapshot.settings,
          catalog: snapshot.catalog,
          payments: snapshot.payments,
          security: snapshot.security,
          mcpServers: snapshot.mcpServers,
          accounts: augmentedAccounts,
          usage: snapshot.usage,
          force: false,
        },
        { onlyIfLocalUnmodified: true, markAsLocalModified: false }
      );
      assert.equal(restoreRes.restored, true);
      assert.ok(restoreRes.sections.includes('accounts'));
      assert.ok(restoreRes.sections.includes('usage'));

      // Check all 4 valid users exist (admin + alice + bob + profileOnly charlie), and deleted.user is excluded
      const users = await db.prepare('SELECT email, credits_balance, plan_id FROM users ORDER BY email ASC').all();
      assert.deepEqual(
        users.map((u) => u.email),
        [
          'alice.gmail@gmail.com',
          'bob.gmail@gmail.com',
          'charlie.gmail@gmail.com',
          'shuvoniloy7@gmail.com',
        ]
      );
      const alice = users.find((u) => u.email === 'alice.gmail@gmail.com');
      assert.equal(alice?.credits_balance, 425000);
      assert.equal(alice?.plan_id, 'plan-pro');
      assert.deepEqual(await getDeletedUserEmails(), ['deleted.user@gmail.com']);

      // Verify exact Admin Overview SQL totals (usage_logs + archived_usage_rollups UNION ALL)
      const totals = await db.prepare(\`
        SELECT
          COALESCE(SUM(requests), 0) AS totalRequests,
          COALESCE(SUM(tokens), 0) AS totalTokens,
          COALESCE(SUM(credits), 0) AS totalCreditsUsed,
          COALESCE(SUM(cost), 0) AS totalEstimatedCostUsd
        FROM (
          SELECT 1 AS requests, (input_tokens + output_tokens) AS tokens, credits_used AS credits, estimated_cost_usd AS cost FROM usage_logs
          UNION ALL
          SELECT requests, (input_tokens + output_tokens) AS tokens, credits_used AS credits, estimated_cost_usd AS cost FROM archived_usage_rollups
        )
      \`).get();
      // Logs: (1200+800) + (3000+1500) + 400 + 250 = 7150 tokens; Rollup: 7500 tokens => 14650
      assert.equal(totals.totalRequests, 14);
      assert.equal(totals.totalTokens, 14650);
      assert.equal(totals.totalCreditsUsed, 25200);
      assert.ok(Math.abs(totals.totalEstimatedCostUsd - 0.645) < 1e-6);

      // Verify provider breakdown
      const byProvider = await db.prepare(\`
        SELECT provider_slug AS providerSlug, SUM(requests) AS requests, SUM(tokens) AS totalTokens, SUM(cost) AS totalCostUsd
        FROM (
          SELECT provider_slug, 1 AS requests, (input_tokens + output_tokens) AS tokens, estimated_cost_usd AS cost FROM usage_logs
          UNION ALL
          SELECT provider_slug, requests, (input_tokens + output_tokens) AS tokens, estimated_cost_usd AS cost FROM archived_usage_rollups
        )
        GROUP BY provider_slug
        ORDER BY provider_slug ASC
      \`).all();
      assert.equal(byProvider.length, 4);
      const openaiRow = byProvider.find((r) => r.providerSlug === 'openai');
      assert.equal(openaiRow?.requests, 11);
      assert.equal(openaiRow?.totalTokens, 9500);

      // Idempotent second restore MUST NOT duplicate usage logs, transactions, or rollups!
      await restoreFromCloudSnapshot(
        {
          accounts: augmentedAccounts,
          usage: snapshot.usage,
          force: false,
        },
        { onlyIfLocalUnmodified: true, markAsLocalModified: false }
      );
      const logCount = (await db.prepare('SELECT COUNT(*) AS c FROM usage_logs').get()).c;
      const txCount = (await db.prepare('SELECT COUNT(*) AS c FROM credit_transactions').get()).c;
      const rollupCount = (await db.prepare('SELECT COUNT(*) AS c FROM archived_usage_rollups').get()).c;
      assert.equal(logCount, 4);
      assert.equal(txCount, 2);
      assert.equal(rollupCount, 1);

      const reExport = await exportAdminCloudSnapshot();
      assert.equal(reExport.accounts.users.length, 4);
      assert.equal(reExport.usage.usageLogs.length, 4);
      if (typeof db.close === 'function') {
        await db.close();
      }
    `;

    try {
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', scriptA],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: '', DATABASE_PATH: dbPathA, ENABLE_FIRESTORE_SYNC: 'true' },
          stdio: 'pipe',
        }
      );
      execFileSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', scriptB],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: '', DATABASE_PATH: dbPathB, ENABLE_FIRESTORE_SYNC: 'true' },
          stdio: 'pipe',
        }
      );
    } catch (err) {
      const execErr = err as { stderr?: Buffer; stdout?: Buffer };
      assert.fail(
        `Accounts & usage round-trip test failed:\n${execErr.stderr?.toString() || ''}\n${execErr.stdout?.toString() || ''}`
      );
    } finally {
      fs.rmSync(tmpDirA, { recursive: true, force: true });
      fs.rmSync(tmpDirB, { recursive: true, force: true });
    }
  });
});


