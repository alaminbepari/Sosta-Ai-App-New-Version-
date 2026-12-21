import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  ListFilter,
  Loader2,
  Lock,
  Pencil,
  Plug,
  Plus,
  Puzzle,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { MAX_ACTIVE_SKILLS_PER_CHAT } from '../../shared/skillParser';
import type {
  McpServerRecord,
  McpWorkspaceStatus,
  UserProfile,
  UserSkillRecord,
  UserSkillSourceType,
} from '../../shared/types';
import { api } from '../lib/api';
import {
  deleteFirestoreSkill,
  subscribeFirestoreSkills,
  upsertFirestoreSkill,
} from '../lib/firestoreSync';
import { loadUserMcpSelection, saveUserMcpSelection } from '../lib/mcpPreferences';
import {
  broadcastSkillsUpdated,
  loadUserActiveSkillIds,
  saveUserActiveSkillIds,
} from '../lib/skillPreferences';
import {
  BrandConnectorLogo,
  VerifiedSealIcon,
  resolveConnectorIconKey,
} from './ConnectorBrandIcons';
import {
  ConnectorDetailPage,
  type ConnectorCatalogItem,
} from './ConnectorDetailPage';
import { SkillsManagerModal } from './SkillsManagerModal';

type HubSectionTab = 'all' | 'connectors' | 'skills' | 'plugins';

const SKILL_SOURCE_LABELS: Record<UserSkillSourceType, string> = {
  custom: 'Custom Skill',
  skill_md: 'SKILL.md',
  claude_skill: 'Claude .skill',
  gpt_instruction: 'ChatGPT',
  gemini_gem: 'Gemini Gem',
};

type ConnectorCategory =
  | 'All'
  | 'Connected'
  | 'Commerce and shopping'
  | 'Communication'
  | 'Productivity'
  | 'Developer'
  | 'Design & Creative'
  | 'Data & Cloud';

const CATEGORIES: ConnectorCategory[] = [
  'All',
  'Connected',
  'Commerce and shopping',
  'Communication',
  'Productivity',
  'Developer',
  'Design & Creative',
  'Data & Cloud',
];

function defineConnector(
  input: Omit<
    ConnectorCatalogItem,
    | 'displayCategory'
    | 'capabilities'
    | 'signInRequired'
    | 'addedDate'
    | 'supportUrl'
    | 'privacyUrl'
    | 'sampleTools'
  > & {
    displayCategory?: string;
    capabilities?: string;
    signInRequired?: boolean;
    addedDate?: string;
    supportUrl?: string;
    privacyUrl?: string;
    sampleTools?: Array<{ name: string; description: string }>;
  }
): ConnectorCatalogItem {
  return {
    ...input,
    displayCategory: input.displayCategory || input.category,
    capabilities: input.capabilities || (input.interactive ? 'In-chat UI' : 'Live tools'),
    signInRequired: input.signInRequired ?? !input.builtinId,
    addedDate: input.addedDate || 'March 2026',
    supportUrl: input.supportUrl || input.docsUrl,
    privacyUrl: input.privacyUrl || `${input.authorUrl.replace(/\/+$/, '')}/privacy`,
    sampleTools: input.sampleTools || [],
  };
}

const CATALOG_PRESETS: ConnectorCatalogItem[] = [
  // Built-in Verified Connectors (Ready Out of the Box)
  defineConnector({
    presetId: 'preset-web',
    builtinId: 'mcp-builtin-web',
    name: 'Web Search & Fetch',
    author: 'SostaAI',
    authorUrl: 'https://sostaai.com',
    docsUrl: 'https://modelcontextprotocol.io/introduction',
    description: 'Search the live web and read articles, docs, and pages in real time',
    category: 'Productivity',
    displayCategory: 'Search and research',
    capabilities: 'Real-time search',
    signInRequired: false,
    verified: true,
    defaultAuto: true,
    defaultEndpointUrl: '',
    authHint: 'Built-in verified connector — active automatically in Auto mode',
    estimatedToolsCount: 2,
    sampleTools: [
      { name: 'web_search', description: 'Search the live web for current news, facts, and docs' },
      { name: 'fetch_url', description: 'Fetch and extract clean readable text from public web pages' },
    ],
    iconKey: 'web',
  }),
  defineConnector({
    presetId: 'preset-context7',
    builtinId: 'mcp-builtin-context7',
    name: 'Context7 Live Docs',
    author: 'Upstash',
    authorUrl: 'https://context7.com',
    docsUrl: 'https://context7.com',
    description: 'Fetch up-to-date framework & library docs for React, Next.js, Tailwind & Supabase',
    category: 'Developer',
    displayCategory: 'Developer documentation',
    signInRequired: false,
    verified: true,
    defaultAuto: true,
    defaultEndpointUrl: 'https://mcp.context7.com/mcp',
    authHint: 'Built-in official Context7 MCP connector — active automatically in Auto mode',
    estimatedToolsCount: 2,
    sampleTools: [
      { name: 'resolve_library_id', description: 'Resolve any npm/framework library to its Context7 ID' },
      { name: 'get_library_docs', description: 'Retrieve version-accurate docs and code examples' },
    ],
    iconKey: 'context7',
  }),
  defineConnector({
    presetId: 'preset-github',
    builtinId: 'mcp-builtin-github',
    name: 'GitHub',
    author: 'GitHub',
    authorUrl: 'https://github.com',
    docsUrl: 'https://docs.github.com',
    privacyUrl: 'https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement',
    description: 'Search repositories, inspect code trees, read files, and track open issues',
    category: 'Developer',
    displayCategory: 'Code and repositories',
    interactive: true,
    signInRequired: false,
    verified: true,
    defaultEndpointUrl: 'https://api.github.com',
    authHint: 'Built-in GitHub Code Explorer connector',
    estimatedToolsCount: 4,
    sampleTools: [
      { name: 'search_repositories', description: 'Find public repositories by keyword or topic' },
      { name: 'read_file', description: 'Read source files directly from a repository' },
      { name: 'list_issues', description: 'Inspect open issues and pull requests' },
    ],
    iconKey: 'github',
  }),

  // Official Remote MCP Connectors (1-Click OAuth Auto-Connect)
  defineConnector({
    presetId: 'preset-hubspot',
    name: 'HubSpot',
    author: 'HubSpot',
    authorUrl: 'https://www.hubspot.com',
    docsUrl: 'https://developers.hubspot.com/mcp',
    supportUrl: 'https://help.hubspot.com',
    privacyUrl: 'https://legal.hubspot.com/privacy-policy',
    description: 'Search CRM contacts, deals, pipelines, and support tickets',
    category: 'Commerce and shopping',
    displayCategory: 'Sales and marketing',
    interactive: true,
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.hubspot.com/mcp',
    authHint: 'Sign in with HubSpot OAuth to connect automatically',
    estimatedToolsCount: 44,
    sampleTools: [
      { name: 'search_crm_objects', description: 'Search contacts, companies, deals, and tickets' },
      { name: 'get_crm_record', description: 'Retrieve full properties and associations for any CRM record' },
      { name: 'create_engagement_note', description: 'Log notes and follow-ups directly to HubSpot deals' },
    ],
    iconKey: 'hubspot',
  }),
  defineConnector({
    presetId: 'preset-notion',
    name: 'Notion',
    author: 'Notion',
    authorUrl: 'https://www.notion.so',
    docsUrl: 'https://developers.notion.com/docs/mcp',
    supportUrl: 'https://www.notion.so/help',
    privacyUrl: 'https://www.notion.so/privacy',
    description: 'Connect your Notion workspace to search, update, and power workflows',
    category: 'Productivity',
    displayCategory: 'Knowledge and docs',
    interactive: true,
    verified: true,
    addedDate: 'October 2025',
    defaultEndpointUrl: 'https://mcp.notion.com/mcp',
    authHint: 'Sign in with Notion to authorize workspace access',
    estimatedToolsCount: 19,
    sampleTools: [
      { name: 'notion-search', description: 'Search pages and databases across your Notion workspace' },
      { name: 'notion-fetch', description: 'Read full structured content of a Notion page or database' },
      { name: 'notion-create-pages', description: 'Create new formatted pages inside Notion' },
    ],
    iconKey: 'notion',
  }),
  defineConnector({
    presetId: 'preset-slack',
    name: 'Slack',
    author: 'Slack',
    authorUrl: 'https://slack.com',
    docsUrl: 'https://api.slack.com',
    supportUrl: 'https://slack.com/help',
    privacyUrl: 'https://slack.com/trust/privacy/privacy-policy',
    description: 'Send messages, create canvases, and fetch Slack data',
    category: 'Communication',
    displayCategory: 'Team messaging',
    interactive: true,
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.slack.com/mcp',
    authHint: 'Sign in with Slack to connect channels and canvases',
    estimatedToolsCount: 16,
    sampleTools: [
      { name: 'search_messages', description: 'Search conversations across public and joined channels' },
      { name: 'send_message', description: 'Post updates or replies to Slack channels' },
      { name: 'create_canvas', description: 'Create structured collaborative Slack canvases' },
    ],
    iconKey: 'slack',
  }),
  defineConnector({
    presetId: 'preset-canva',
    name: 'Canva',
    author: 'Canva',
    authorUrl: 'https://www.canva.com',
    docsUrl: 'https://www.canva.dev/docs/connect',
    supportUrl: 'https://www.canva.com/help',
    privacyUrl: 'https://www.canva.com/policies/privacy-policy',
    description: 'Search, create, autofill, and export Canva designs',
    category: 'Design & Creative',
    displayCategory: 'Design and creative',
    interactive: true,
    verified: true,
    addedDate: 'December 2025',
    defaultEndpointUrl: 'https://mcp.canva.com/mcp',
    authHint: 'Sign in with Canva to connect your design library',
    estimatedToolsCount: 14,
    sampleTools: [
      { name: 'search_designs', description: 'Find designs and brand templates in Canva' },
      { name: 'create_design', description: 'Generate new presentation, social, or poster designs' },
      { name: 'export_design', description: 'Export designs as PNG, PDF, or MP4' },
    ],
    iconKey: 'canva',
  }),
  defineConnector({
    presetId: 'preset-supabase',
    name: 'Supabase',
    author: 'Supabase',
    authorUrl: 'https://supabase.com',
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    supportUrl: 'https://supabase.com/support',
    privacyUrl: 'https://supabase.com/privacy',
    description: 'Inspect Postgres schemas, query tables, and manage database migrations',
    category: 'Data & Cloud',
    displayCategory: 'Database and backend',
    interactive: true,
    verified: true,
    addedDate: 'October 2025',
    defaultEndpointUrl: 'https://mcp.supabase.com/mcp',
    authHint: 'Sign in with Supabase to connect your projects',
    estimatedToolsCount: 24,
    sampleTools: [
      { name: 'list_tables', description: 'Inspect tables, columns, and RLS policies' },
      { name: 'execute_sql', description: 'Run queries and inspect live database results' },
      { name: 'apply_migration', description: 'Create and apply schema migrations safely' },
    ],
    iconKey: 'supabase',
  }),
  defineConnector({
    presetId: 'preset-figma',
    name: 'Figma',
    author: 'Figma',
    authorUrl: 'https://www.figma.com',
    docsUrl: 'https://help.figma.com',
    supportUrl: 'https://help.figma.com',
    privacyUrl: 'https://www.figma.com/legal/privacy',
    description: 'Inspect frames, design tokens, and convert Figma layouts to code',
    category: 'Design & Creative',
    displayCategory: 'UI design and prototyping',
    interactive: true,
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.figma.com/mcp',
    authHint: 'Sign in with Figma to access frames and variables',
    estimatedToolsCount: 12,
    sampleTools: [
      { name: 'get_design_context', description: 'Extract layout, spacing, and Tailwind-ready design specs' },
      { name: 'get_variable_defs', description: 'Read Figma color, typography, and spacing tokens' },
    ],
    iconKey: 'figma',
  }),
  defineConnector({
    presetId: 'preset-linear',
    name: 'Linear',
    author: 'Linear',
    authorUrl: 'https://linear.app',
    docsUrl: 'https://linear.app/docs/mcp',
    supportUrl: 'https://linear.app/docs',
    privacyUrl: 'https://linear.app/privacy',
    description: 'Create issues, triage bugs, and track engineering product cycles',
    category: 'Developer',
    displayCategory: 'Issue tracking',
    verified: true,
    addedDate: 'October 2025',
    defaultEndpointUrl: 'https://mcp.linear.app/mcp',
    authHint: 'Sign in with Linear to authorize issue tracking',
    estimatedToolsCount: 22,
    sampleTools: [
      { name: 'list_issues', description: 'Filter issues by team, assignee, cycle, or state' },
      { name: 'create_issue', description: 'Create new Linear issues with labels and priority' },
    ],
    iconKey: 'linear',
  }),
  defineConnector({
    presetId: 'preset-stripe',
    name: 'Stripe',
    author: 'Stripe',
    authorUrl: 'https://stripe.com',
    docsUrl: 'https://docs.stripe.com/mcp',
    supportUrl: 'https://support.stripe.com',
    privacyUrl: 'https://stripe.com/privacy',
    description: 'Inspect customers, invoices, subscriptions, and payment links',
    category: 'Commerce and shopping',
    displayCategory: 'Payments and billing',
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.stripe.com',
    authHint: 'Sign in with Stripe to connect live billing tools',
    estimatedToolsCount: 26,
    sampleTools: [
      { name: 'list_customers', description: 'Inspect Stripe customers and subscriptions' },
      { name: 'create_payment_link', description: 'Generate instant checkout payment links' },
      { name: 'list_invoices', description: 'Check invoice payment statuses and balances' },
    ],
    iconKey: 'stripe',
  }),
  defineConnector({
    presetId: 'preset-vercel',
    name: 'Vercel',
    author: 'Vercel',
    authorUrl: 'https://vercel.com',
    docsUrl: 'https://vercel.com/docs/mcp/vercel-mcp',
    supportUrl: 'https://vercel.com/help',
    privacyUrl: 'https://vercel.com/legal/privacy-policy',
    description: 'Inspect deployments, custom domains, and live build logs',
    category: 'Developer',
    displayCategory: 'Cloud hosting and deployments',
    verified: true,
    addedDate: 'December 2025',
    defaultEndpointUrl: 'https://mcp.vercel.com',
    authHint: 'Sign in with Vercel to inspect deployments and logs',
    estimatedToolsCount: 18,
    sampleTools: [
      { name: 'list_deployments', description: 'Inspect recent production and preview deployments' },
      { name: 'get_deployment_build_logs', description: 'Debug build output and runtime errors' },
    ],
    iconKey: 'vercel',
  }),
  defineConnector({
    presetId: 'preset-jira',
    name: 'Jira',
    author: 'Atlassian',
    authorUrl: 'https://www.atlassian.com',
    docsUrl: 'https://developer.atlassian.com',
    supportUrl: 'https://support.atlassian.com',
    privacyUrl: 'https://www.atlassian.com/legal/privacy-policy',
    description: 'Search tickets, update sprint statuses, and link pull requests',
    category: 'Developer',
    displayCategory: 'Project management',
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.atlassian.com/v1/sse',
    authHint: 'Sign in with Atlassian to connect Jira & Confluence',
    estimatedToolsCount: 28,
    sampleTools: [
      { name: 'search_jira_issues', description: 'Run JQL searches across projects and sprints' },
      { name: 'create_jira_issue', description: 'Create stories, bugs, and subtasks directly' },
    ],
    iconKey: 'jira',
  }),
  defineConnector({
    presetId: 'preset-sentry',
    name: 'Sentry',
    author: 'Sentry',
    authorUrl: 'https://sentry.io',
    docsUrl: 'https://docs.sentry.io/product/sentry-mcp',
    supportUrl: 'https://sentry.io/support',
    privacyUrl: 'https://sentry.io/privacy',
    description: 'Inspect stack traces, production errors, and release health',
    category: 'Developer',
    displayCategory: 'Error monitoring',
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.sentry.dev/mcp',
    authHint: 'Sign in with Sentry to inspect live stack traces',
    estimatedToolsCount: 16,
    sampleTools: [
      { name: 'search_issues', description: 'Find unresolved production exceptions and regressions' },
      { name: 'get_issue_details', description: 'Inspect full stack traces and breadcrumbs' },
    ],
    iconKey: 'sentry',
  }),
  defineConnector({
    presetId: 'preset-cloudflare',
    name: 'Cloudflare Docs',
    author: 'Cloudflare',
    authorUrl: 'https://www.cloudflare.com',
    docsUrl: 'https://developers.cloudflare.com/agents/model-context-protocol',
    supportUrl: 'https://developers.cloudflare.com',
    privacyUrl: 'https://www.cloudflare.com/privacypolicy',
    description: 'Search live Cloudflare Workers, Pages, R2, and DNS documentation',
    category: 'Data & Cloud',
    displayCategory: 'Cloud infrastructure docs',
    signInRequired: false,
    verified: true,
    addedDate: 'October 2025',
    defaultEndpointUrl: 'https://docs.mcp.cloudflare.com/mcp',
    authHint: 'Public docs MCP — connects instantly with 1 click',
    estimatedToolsCount: 4,
    sampleTools: [
      { name: 'search_cloudflare_documentation', description: 'Search Workers, Pages, D1, R2, and DNS docs' },
    ],
    iconKey: 'cloudflare',
  }),
  defineConnector({
    presetId: 'preset-paypal',
    name: 'PayPal',
    author: 'PayPal',
    authorUrl: 'https://www.paypal.com',
    docsUrl: 'https://developer.paypal.com',
    supportUrl: 'https://www.paypal.com/us/cshelp',
    privacyUrl: 'https://www.paypal.com/us/legalhub/privacy-full',
    description: 'Track transactions, create invoices, and inspect payout summaries',
    category: 'Commerce and shopping',
    displayCategory: 'Payments and invoicing',
    verified: true,
    addedDate: 'December 2025',
    defaultEndpointUrl: 'https://mcp.paypal.com/mcp',
    authHint: 'Sign in with PayPal to connect billing tools',
    estimatedToolsCount: 15,
    sampleTools: [
      { name: 'list_invoices', description: 'View recent PayPal invoices and payment status' },
      { name: 'create_invoice', description: 'Draft and prepare PayPal customer invoices' },
    ],
    iconKey: 'paypal',
  }),
  defineConnector({
    presetId: 'preset-asana',
    name: 'Asana',
    author: 'Asana',
    authorUrl: 'https://asana.com',
    docsUrl: 'https://developers.asana.com',
    supportUrl: 'https://help.asana.com',
    privacyUrl: 'https://asana.com/terms#privacy-statement',
    description: 'Manage tasks, team milestones, and sprint deliverables',
    category: 'Productivity',
    displayCategory: 'Work management',
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.asana.com/sse',
    authHint: 'Sign in with Asana to connect projects and tasks',
    estimatedToolsCount: 20,
    sampleTools: [
      { name: 'search_tasks', description: 'Find tasks across workspaces and projects' },
      { name: 'create_task', description: 'Create assigned tasks with due dates' },
    ],
    iconKey: 'asana',
  }),
  defineConnector({
    presetId: 'preset-zapier',
    name: 'Zapier',
    author: 'Zapier',
    authorUrl: 'https://zapier.com',
    docsUrl: 'https://zapier.com/mcp',
    supportUrl: 'https://help.zapier.com',
    privacyUrl: 'https://zapier.com/privacy',
    description: 'Trigger 7,000+ app automations and multi-step workflows from chat',
    category: 'Productivity',
    displayCategory: 'Workflow automation',
    interactive: true,
    verified: true,
    addedDate: 'November 2025',
    defaultEndpointUrl: 'https://mcp.zapier.com/api/mcp/mcp',
    authHint: 'Sign in with Zapier MCP to trigger your Zaps',
    estimatedToolsCount: 30,
    sampleTools: [
      { name: 'run_zap_action', description: 'Execute any enabled Zapier app action directly' },
    ],
    iconKey: 'zapier',
  }),

  // Google Workspace & Popular Cloud Suite Connectors
  defineConnector({
    presetId: 'preset-gdrive',
    name: 'Google Drive',
    author: 'Google',
    authorUrl: 'https://workspace.google.com',
    docsUrl: 'https://developers.google.com/workspace/drive',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Search, read, and upload files instantly',
    category: 'Productivity',
    displayCategory: 'Cloud storage and files',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Google Drive MCP bridge URL',
    estimatedToolsCount: 14,
    sampleTools: [
      { name: 'search_files', description: 'Search Drive files and folders by query' },
      { name: 'read_file_content', description: 'Extract text from Drive documents and PDFs' },
    ],
    iconKey: 'gdrive',
  }),
  defineConnector({
    presetId: 'preset-gmail',
    name: 'Gmail',
    author: 'Google',
    authorUrl: 'https://workspace.google.com',
    docsUrl: 'https://developers.google.com/workspace/gmail',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Draft replies, summarize threads, & search your inbox',
    category: 'Communication',
    displayCategory: 'Email and communication',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Gmail MCP bridge URL',
    estimatedToolsCount: 12,
    sampleTools: [
      { name: 'search_messages', description: 'Search emails by sender, subject, or label' },
      { name: 'create_draft', description: 'Prepare clean email replies in Gmail Drafts' },
    ],
    iconKey: 'gmail',
  }),
  defineConnector({
    presetId: 'preset-gcalendar',
    name: 'Google Calendar',
    author: 'Google',
    authorUrl: 'https://workspace.google.com',
    docsUrl: 'https://developers.google.com/workspace/calendar',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Manage your schedule and coordinate meetings effortlessly',
    category: 'Productivity',
    displayCategory: 'Scheduling and calendar',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Google Calendar MCP bridge URL',
    estimatedToolsCount: 10,
    sampleTools: [
      { name: 'list_events', description: 'Check upcoming meetings and availability' },
      { name: 'create_event', description: 'Schedule meetings with invites and notes' },
    ],
    iconKey: 'gcalendar',
  }),
  defineConnector({
    presetId: 'preset-gsheets',
    name: 'Google Sheets',
    author: 'Google',
    authorUrl: 'https://workspace.google.com',
    docsUrl: 'https://developers.google.com/workspace/sheets',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Read, analyze, and update your spreadsheets',
    category: 'Productivity',
    displayCategory: 'Spreadsheets and analytics',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Google Sheets MCP bridge URL',
    estimatedToolsCount: 11,
    sampleTools: [
      { name: 'read_sheet_range', description: 'Read structured rows and formulas from any sheet' },
      { name: 'append_rows', description: 'Append new records to a spreadsheet cleanly' },
    ],
    iconKey: 'gsheets',
  }),
  defineConnector({
    presetId: 'preset-gdocs',
    name: 'Google Docs',
    author: 'Google',
    authorUrl: 'https://workspace.google.com',
    docsUrl: 'https://developers.google.com/workspace/docs',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Edit, comment on, and summarize your documents',
    category: 'Productivity',
    displayCategory: 'Documents and writing',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Google Docs MCP bridge URL',
    estimatedToolsCount: 9,
    sampleTools: [
      { name: 'read_document', description: 'Read full Google Doc structure and comments' },
      { name: 'create_document', description: 'Draft formatted Google Docs from chat' },
    ],
    iconKey: 'gdocs',
  }),
  defineConnector({
    presetId: 'preset-m365',
    name: 'Microsoft 365',
    author: 'Microsoft',
    authorUrl: 'https://www.microsoft.com/microsoft-365',
    docsUrl: 'https://learn.microsoft.com/graph',
    privacyUrl: 'https://privacy.microsoft.com',
    description: 'Search Outlook mail, OneDrive files, and Microsoft Teams threads',
    category: 'Productivity',
    displayCategory: 'Enterprise productivity',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Microsoft 365 MCP bridge URL',
    estimatedToolsCount: 18,
    iconKey: 'm365',
  }),
  defineConnector({
    presetId: 'preset-shopify',
    name: 'Shopify',
    author: 'Shopify',
    authorUrl: 'https://www.shopify.com',
    docsUrl: 'https://shopify.dev/docs/apps/build/storefront-mcp',
    privacyUrl: 'https://www.shopify.com/legal/privacy',
    description: 'Manage store products, track orders, inventory, and sales analytics',
    category: 'Commerce and shopping',
    displayCategory: 'E-commerce and storefronts',
    interactive: true,
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect using your store MCP endpoint (https://your-store.myshopify.com/api/mcp)',
    estimatedToolsCount: 20,
    iconKey: 'shopify',
  }),
  defineConnector({
    presetId: 'preset-woocommerce',
    name: 'WooCommerce',
    author: 'Automattic',
    authorUrl: 'https://woocommerce.com',
    docsUrl: 'https://developer.woocommerce.com',
    privacyUrl: 'https://automattic.com/privacy',
    description: 'Check store orders, products, coupons, and customer support queries',
    category: 'Commerce and shopping',
    displayCategory: 'E-commerce stores',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your WooCommerce MCP bridge URL',
    estimatedToolsCount: 14,
    iconKey: 'woocommerce',
  }),
  defineConnector({
    presetId: 'preset-whatsapp',
    name: 'WhatsApp Business',
    author: 'Meta',
    authorUrl: 'https://business.whatsapp.com',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp',
    privacyUrl: 'https://www.whatsapp.com/legal/privacy-policy',
    description: 'Send approved templates, read customer chats, and automate replies',
    category: 'Communication',
    displayCategory: 'Customer messaging',
    interactive: true,
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your WhatsApp Business MCP bridge URL',
    estimatedToolsCount: 10,
    iconKey: 'whatsapp',
  }),
  defineConnector({
    presetId: 'preset-discord',
    name: 'Discord',
    author: 'Discord',
    authorUrl: 'https://discord.com',
    docsUrl: 'https://discord.com/developers/docs',
    privacyUrl: 'https://discord.com/privacy',
    description: 'Read server channels, post updates, and manage community threads',
    category: 'Communication',
    displayCategory: 'Community messaging',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Discord MCP server URL',
    estimatedToolsCount: 12,
    iconKey: 'discord',
  }),
  defineConnector({
    presetId: 'preset-telegram',
    name: 'Telegram Bot',
    author: 'Telegram',
    authorUrl: 'https://telegram.org',
    docsUrl: 'https://core.telegram.org/bots/api',
    privacyUrl: 'https://telegram.org/privacy',
    description: 'Broadcast updates, inspect channel messages, and trigger bot flows',
    category: 'Communication',
    displayCategory: 'Bot messaging',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Telegram MCP server URL',
    estimatedToolsCount: 9,
    iconKey: 'telegram',
  }),
  defineConnector({
    presetId: 'preset-zoom',
    name: 'Zoom',
    author: 'Zoom',
    authorUrl: 'https://zoom.us',
    docsUrl: 'https://developers.zoom.us',
    privacyUrl: 'https://explore.zoom.us/en/privacy',
    description: 'Schedule meetings, fetch recordings, and summarize call transcripts',
    category: 'Communication',
    displayCategory: 'Video meetings',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Zoom MCP server URL',
    estimatedToolsCount: 11,
    iconKey: 'zoom',
  }),
  defineConnector({
    presetId: 'preset-firebase',
    name: 'Firebase',
    author: 'Google',
    authorUrl: 'https://firebase.google.com',
    docsUrl: 'https://firebase.google.com/docs',
    privacyUrl: 'https://firebase.google.com/support/privacy',
    description: 'Inspect Firestore collections, Auth users, and Cloud project configs',
    category: 'Data & Cloud',
    displayCategory: 'App backend and database',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Firebase MCP server URL',
    estimatedToolsCount: 16,
    iconKey: 'firebase',
  }),
  defineConnector({
    presetId: 'preset-postgres',
    name: 'PostgreSQL',
    author: 'PostgreSQL',
    authorUrl: 'https://www.postgresql.org',
    docsUrl: 'https://www.postgresql.org/docs',
    privacyUrl: 'https://www.postgresql.org/about/policies/privacy',
    description: 'Run safe read-only SQL queries and explore live database schemas',
    category: 'Data & Cloud',
    displayCategory: 'SQL databases',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your hosted Postgres MCP endpoint',
    estimatedToolsCount: 8,
    iconKey: 'postgres',
  }),
  defineConnector({
    presetId: 'preset-trello',
    name: 'Trello',
    author: 'Atlassian',
    authorUrl: 'https://trello.com',
    docsUrl: 'https://developer.atlassian.com/cloud/trello',
    privacyUrl: 'https://www.atlassian.com/legal/privacy-policy',
    description: 'Create cards, move lists, and stay on top of project boards',
    category: 'Productivity',
    displayCategory: 'Kanban boards',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Trello MCP endpoint',
    estimatedToolsCount: 12,
    iconKey: 'trello',
  }),
  defineConnector({
    presetId: 'preset-airtable',
    name: 'Airtable',
    author: 'Airtable',
    authorUrl: 'https://www.airtable.com',
    docsUrl: 'https://airtable.com/developers/web/api/introduction',
    privacyUrl: 'https://www.airtable.com/company/privacy',
    description: 'Query bases, update structured tables, and automate records',
    category: 'Data & Cloud',
    displayCategory: 'No-code databases',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Airtable MCP endpoint',
    estimatedToolsCount: 14,
    iconKey: 'airtable',
  }),
  defineConnector({
    presetId: 'preset-dropbox',
    name: 'Dropbox',
    author: 'Dropbox',
    authorUrl: 'https://www.dropbox.com',
    docsUrl: 'https://www.dropbox.com/developers',
    privacyUrl: 'https://www.dropbox.com/privacy',
    description: 'Browse, search, and share cloud folders and project files',
    category: 'Productivity',
    displayCategory: 'Cloud file storage',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Dropbox MCP endpoint',
    estimatedToolsCount: 10,
    iconKey: 'dropbox',
  }),
  defineConnector({
    presetId: 'preset-youtube',
    name: 'YouTube',
    author: 'Google',
    authorUrl: 'https://www.youtube.com',
    docsUrl: 'https://developers.google.com/youtube/v3',
    privacyUrl: 'https://policies.google.com/privacy',
    description: 'Search videos, pull transcripts, and analyze channel performance',
    category: 'Design & Creative',
    displayCategory: 'Video and media',
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your YouTube MCP endpoint',
    estimatedToolsCount: 8,
    iconKey: 'youtube',
  }),
  defineConnector({
    presetId: 'preset-miro',
    name: 'Miro',
    author: 'Miro',
    authorUrl: 'https://miro.com',
    docsUrl: 'https://developers.miro.com',
    privacyUrl: 'https://miro.com/legal/privacy-policy',
    description: 'Read collaborative boards, sticky notes, and architecture diagrams',
    category: 'Design & Creative',
    displayCategory: 'Whiteboards and diagrams',
    interactive: true,
    verified: true,
    defaultEndpointUrl: '',
    requiresCustomUrl: true,
    authHint: 'Connect via your Miro MCP endpoint',
    estimatedToolsCount: 12,
    iconKey: 'miro',
  }),
];

interface ConnectorsDirectoryViewProps {
  user: UserProfile;
  firebaseUid?: string | null;
  onBack: () => void;
  onOpenUpgrade: () => void;
}

export function ConnectorsDirectoryView({
  user,
  firebaseUid = null,
  onBack,
  onOpenUpgrade,
}: ConnectorsDirectoryViewProps) {
  const effectivePlanSlug = user.role === 'admin' ? 'admin' : user.planSlug;
  const [status, setStatus] = useState<McpWorkspaceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    loadUserMcpSelection(user.id, effectivePlanSlug)
  );

  const [hubTab, setHubTab] = useState<HubSectionTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<ConnectorCategory>('All');
  const [onlyConnectedFilter, setOnlyConnectedFilter] = useState(false);

  // User Custom Skills state (unified inside Plugins hub & synced live with ChatInterface)
  const [skills, setSkills] = useState<UserSkillRecord[]>([]);
  const skillsRef = useRef<UserSkillRecord[]>([]);
  skillsRef.current = skills;
  const [skillsLoading, setSkillsLoading] = useState(true);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>(() =>
    loadUserActiveSkillIds(user.id)
  );
  const [skillsModalOpen, setSkillsModalOpen] = useState(false);
  const [skillsModalMode, setSkillsModalMode] = useState<'create' | 'import' | 'edit'>('create');
  const [editingSkill, setEditingSkill] = useState<UserSkillRecord | null>(null);
  const [confirmDeleteSkillId, setConfirmDeleteSkillId] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);

  // Full Connector Details Page selection
  const [selectedDetailTarget, setSelectedDetailTarget] = useState<
    { kind: 'preset'; presetId: string } | { kind: 'server'; serverId: string } | null
  >(null);

  // Separate "Custom MCP" Modal for manually adding custom remote HTTPS servers
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customHint, setCustomHint] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formHeaderName, setFormHeaderName] = useState('Authorization');
  const [formHeaderValue, setFormHeaderValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const persistSelectedIds = useCallback(
    (next: string[]) => {
      setSelectedIds(next);
      saveUserMcpSelection(user.id, next, true);
    },
    [user.id]
  );

  const enableServerId = useCallback(
    (serverId: string) => {
      setSelectedIds((prev) => {
        if (prev.includes(serverId)) return prev;
        const next = [...prev, serverId];
        saveUserMcpSelection(user.id, next, true);
        return next;
      });
    },
    [user.id]
  );

  const loadServers = useCallback(async (): Promise<McpServerRecord[]> => {
    setLoading(true);
    try {
      const data = await api.getMcpServers();
      setStatus(data);
      if (data.enabled && data.planAllowed) {
        const validIds = new Set(data.servers.filter((s) => s.enabled).map((s) => s.id));
        setSelectedIds((prev) => {
          const cleaned = prev.filter((id) => validIds.has(id));
          if (cleaned.length !== prev.length) {
            saveUserMcpSelection(user.id, cleaned, false);
          }
          return cleaned;
        });
      } else {
        setSelectedIds([]);
      }
      return data.servers;
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load connectors.',
      });
      return [];
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const data = await api.getSkills();
      setSkills(data.skills);
      const validIds = new Set(data.skills.filter((s) => s.isEnabled).map((s) => s.id));
      setSelectedSkillIds((prev) => {
        const cleaned = prev.filter((id) => validIds.has(id));
        if (cleaned.length !== prev.length) {
          saveUserActiveSkillIds(user.id, cleaned, false);
        }
        return cleaned;
      });
    } catch {
      // Non-fatal: keep hub usable if skills endpoint fails transiently
    } finally {
      setSkillsLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    void loadServers();
    void loadSkills();
  }, [loadServers, loadSkills]);

  useEffect(() => {
    const handleExternalMcp = (e: Event) => {
      const detail = (e as CustomEvent<{ selectedIds?: string[] }>).detail;
      if (detail && Array.isArray(detail.selectedIds)) {
        setSelectedIds(detail.selectedIds.filter((v): v is string => typeof v === 'string'));
      }
      void loadServers();
    };
    const handleExternalSkills = (e: Event) => {
      const detail = (e as CustomEvent<{ selectedSkillIds?: string[] }>).detail;
      if (detail && Array.isArray(detail.selectedSkillIds)) {
        setSelectedSkillIds(
          detail.selectedSkillIds.filter((v): v is string => typeof v === 'string')
        );
      }
      void loadSkills();
    };
    window.addEventListener('sostaai:mcp-updated', handleExternalMcp);
    window.addEventListener('sostaai:skills-updated', handleExternalSkills);
    return () => {
      window.removeEventListener('sostaai:mcp-updated', handleExternalMcp);
      window.removeEventListener('sostaai:skills-updated', handleExternalSkills);
    };
  }, [loadServers, loadSkills]);

  useEffect(() => {
    if (!firebaseUid) return;
    const unsub = subscribeFirestoreSkills(firebaseUid, (cloudSkills) => {
      if (cloudSkills.length === 0) return;
      const localMap = new Map(skillsRef.current.map((s) => [s.id, s]));
      const needsSqlSync = cloudSkills.some((cs) => {
        const local = localMap.get(cs.id);
        return !local || cs.updatedAt > local.updatedAt;
      });
      if (!needsSqlSync) return;
      void api
        .syncSkillsFromCloud(cloudSkills)
        .then((res) => {
          setSkills(res.skills);
        })
        .catch(() => {});
    });
    return () => unsub();
  }, [firebaseUid]);

  const toggleActiveInChat = useCallback(
    (serverId: string) => {
      const next = selectedIds.includes(serverId)
        ? selectedIds.filter((id) => id !== serverId)
        : [...selectedIds, serverId];
      persistSelectedIds(next);
    },
    [persistSelectedIds, selectedIds]
  );

  const toggleSkillActiveInChat = useCallback(
    (skillId: string) => {
      setSelectedSkillIds((prev) => {
        let next: string[];
        if (prev.includes(skillId)) {
          next = prev.filter((id) => id !== skillId);
        } else {
          if (prev.length >= MAX_ACTIVE_SKILLS_PER_CHAT) {
            setFeedback({
              type: 'err',
              text: `Maximum ${MAX_ACTIVE_SKILLS_PER_CHAT} custom skills can be active at once in chat.`,
            });
            return prev;
          }
          next = [...prev, skillId];
        }
        saveUserActiveSkillIds(user.id, next, true);
        return next;
      });
    },
    [user.id]
  );

  const handleSkillSaved = useCallback(
    (saved: UserSkillRecord, options?: { autoEnable?: boolean }) => {
      setSkills((prev) => {
        const exists = prev.some((s) => s.id === saved.id);
        return exists
          ? prev.map((s) => (s.id === saved.id ? saved : s))
          : [saved, ...prev];
      });
      let broadcasted = false;
      if (options?.autoEnable && saved.isEnabled) {
        setSelectedSkillIds((prev) => {
          if (prev.includes(saved.id) || prev.length >= MAX_ACTIVE_SKILLS_PER_CHAT) return prev;
          const next = [...prev, saved.id];
          saveUserActiveSkillIds(user.id, next, true);
          broadcasted = true;
          return next;
        });
      }
      if (!broadcasted) {
        broadcastSkillsUpdated();
      }
      if (firebaseUid) {
        void upsertFirestoreSkill(firebaseUid, saved).catch(() => {});
      }
      setFeedback({
        type: 'ok',
        text: `Saved skill "${saved.name}".`,
      });
    },
    [user.id, firebaseUid]
  );

  const handleDeleteSkill = useCallback(
    async (skill: UserSkillRecord) => {
      setDeletingSkillId(skill.id);
      setFeedback(null);
      try {
        await api.deleteSkill(skill.id);
        setSkills((prev) => prev.filter((s) => s.id !== skill.id));
        setSelectedSkillIds((prev) => {
          const next = prev.filter((id) => id !== skill.id);
          saveUserActiveSkillIds(user.id, next, true);
          return next;
        });
        if (firebaseUid) {
          void deleteFirestoreSkill(firebaseUid, skill.id).catch(() => {});
        }
        setConfirmDeleteSkillId(null);
        setFeedback({ type: 'ok', text: `Deleted skill "${skill.name}".` });
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to delete skill.',
        });
      } finally {
        setDeletingSkillId(null);
      }
    },
    [user.id, firebaseUid]
  );

  // Match live servers from backend to presets, plus collect extra custom/admin servers
  const { matchedRows, extraServers } = useMemo(() => {
    const servers = status?.servers || [];
    const usedServerIds = new Set<string>();

    const rows = CATALOG_PRESETS.map((preset) => {
      const server = servers.find((s) => {
        if (preset.builtinId && s.id === preset.builtinId) return true;
        if (
          preset.defaultEndpointUrl &&
          s.endpointUrl &&
          s.endpointUrl.toLowerCase() === preset.defaultEndpointUrl.toLowerCase()
        ) {
          return true;
        }
        return s.name.trim().toLowerCase() === preset.name.trim().toLowerCase();
      });
      if (server) usedServerIds.add(server.id);
      return { preset, server: server || null };
    });

    const extras = servers.filter((s) => !usedServerIds.has(s.id));
    return { matchedRows: rows, extraServers: extras };
  }, [status]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPresetRows = useMemo(() => {
    return matchedRows.filter(({ preset, server }) => {
      const isConnected = Boolean(server && server.enabled);
      if (onlyConnectedFilter && !isConnected) return false;
      if (hubTab === 'plugins' && !preset.builtinId) return false;
      if (hubTab === 'connectors') {
        if (activeCategory === 'Connected' && !isConnected) return false;
        if (
          activeCategory !== 'All' &&
          activeCategory !== 'Connected' &&
          preset.category !== activeCategory
        ) {
          return false;
        }
      }
      if (!normalizedQuery) return true;
      return (
        preset.name.toLowerCase().includes(normalizedQuery) ||
        preset.description.toLowerCase().includes(normalizedQuery) ||
        preset.displayCategory.toLowerCase().includes(normalizedQuery) ||
        preset.author.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [matchedRows, hubTab, activeCategory, onlyConnectedFilter, normalizedQuery]);

  const filteredExtraServers = useMemo(() => {
    if (
      hubTab === 'connectors' &&
      activeCategory !== 'All' &&
      activeCategory !== 'Connected' &&
      !normalizedQuery
    ) {
      return [];
    }
    return extraServers.filter((srv) => {
      if (
        (onlyConnectedFilter || (hubTab === 'connectors' && activeCategory === 'Connected')) &&
        !srv.enabled
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        srv.name.toLowerCase().includes(normalizedQuery) ||
        (srv.description || '').toLowerCase().includes(normalizedQuery) ||
        (srv.endpointUrl || '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [extraServers, hubTab, activeCategory, onlyConnectedFilter, normalizedQuery]);

  const filteredSkills = useMemo(() => {
    return skills.filter((skill) => {
      const isActive = skill.isEnabled && selectedSkillIds.includes(skill.id);
      if (onlyConnectedFilter && !isActive) return false;
      if (!normalizedQuery) return true;
      return (
        skill.name.toLowerCase().includes(normalizedQuery) ||
        skill.description.toLowerCase().includes(normalizedQuery) ||
        skill.instructions.toLowerCase().includes(normalizedQuery) ||
        SKILL_SOURCE_LABELS[skill.sourceType].toLowerCase().includes(normalizedQuery)
      );
    });
  }, [skills, selectedSkillIds, onlyConnectedFilter, normalizedQuery]);

  const openCustomServerModal = (prefill?: ConnectorCatalogItem) => {
    setFeedback(null);
    setCustomHint(prefill?.authHint || null);
    setFormName(prefill?.name || '');
    setFormDesc(prefill?.description || '');
    setFormUrl(prefill?.defaultEndpointUrl || '');
    setFormHeaderName('Authorization');
    setFormHeaderValue('');
    setShowCustomModal(true);
  };

  const handleConnectCustomServer = async (e: FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formUrl.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.createMcpServer({
        name: formName.trim(),
        description: formDesc.trim(),
        endpointUrl: formUrl.trim(),
        authHeaderName: formHeaderValue.trim() ? formHeaderName.trim() || 'Authorization' : null,
        authHeaderValue: formHeaderValue.trim() || null,
      });
      await loadServers();
      enableServerId(res.server.id);
      setShowCustomModal(false);
      setFeedback({
        type: res.discoveryOk ? 'ok' : 'err',
        text: res.discoveryOk
          ? `Connected ${res.server.name} (${res.server.discoveredTools.length} live tools ready).`
          : `Saved ${res.server.name}, but tool discovery returned: ${res.discoveryError || 'check endpoint/token'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add custom MCP server.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Resolve full Connector Details view target when user tapped a connector row
  const resolvedDetail = useMemo(() => {
    if (!selectedDetailTarget) return null;
    if (selectedDetailTarget.kind === 'preset') {
      const found = matchedRows.find((r) => r.preset.presetId === selectedDetailTarget.presetId);
      return found ? { preset: found.preset, server: found.server } : null;
    }
    const srv = (status?.servers || []).find((s) => s.id === selectedDetailTarget.serverId);
    return srv ? { preset: null, server: srv } : null;
  }, [matchedRows, selectedDetailTarget, status]);

  const activeCount = selectedIds.filter((id) =>
    status?.servers.some((s) => s.id === id && s.enabled)
  ).length;
  const activeSkillsCount = skills.filter(
    (s) => s.isEnabled && selectedSkillIds.includes(s.id)
  ).length;
  const connectedCount = (status?.servers || []).filter((s) => s.enabled).length;
  const customCount = (status?.servers || []).filter((s) => s.scope === 'user').length;
  const builtinPluginCount = matchedRows.filter((r) => Boolean(r.preset.builtinId)).length + customCount;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {resolvedDetail ? (
        <ConnectorDetailPage
          preset={resolvedDetail.preset}
          server={resolvedDetail.server}
          isActiveInChat={Boolean(
            resolvedDetail.server &&
              selectedIds.includes(resolvedDetail.server.id) &&
              resolvedDetail.server.enabled
          )}
          allowCustomUserServers={Boolean(status?.allowCustomUserServers)}
          onBack={() => setSelectedDetailTarget(null)}
          onReturnToChat={onBack}
          onToggleActive={toggleActiveInChat}
          onEnableServerId={enableServerId}
          onRefreshServers={loadServers}
          onOpenCustomFallback={(preset) => openCustomServerModal(preset)}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col bg-[#F7F7F8] dark:bg-[#171717] text-[#0D0D0D] dark:text-[#F4F4F6]">
          {/* Clean 3-Zone Top App Bar */}
          <header className="shrink-0 h-[56px] px-3 sm:px-6 border-b border-black/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-4 bg-[#F7F7F8]/95 dark:bg-[#171717]/95 backdrop-blur-md sticky top-0 z-20">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to workspace"
              className="w-10 h-10 -ml-1 rounded-full inline-flex items-center justify-center text-[#111111] dark:text-[#F4F4F6] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0"
            >
              <ArrowLeft className="w-[21px] h-[21px] stroke-[1.8]" />
            </button>

            <h1 className="font-display text-[17.5px] sm:text-[18.5px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white truncate">
              Plugins
            </h1>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setOnlyConnectedFilter((prev) => !prev)}
                aria-label="Filter active and connected items"
                aria-pressed={onlyConnectedFilter}
                title={onlyConnectedFilter ? 'Showing active & connected only' : 'Filter active & connected'}
                className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors ${
                  onlyConnectedFilter
                    ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                    : 'text-[#111111] dark:text-[#F4F4F6] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <ListFilter className="w-[20px] h-[20px] stroke-[1.8]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingSkill(null);
                  setSkillsModalMode('create');
                  setSkillsModalOpen(true);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white dark:bg-[#242428] hover:bg-[#F3F3F5] dark:hover:bg-[#2E2E34] text-[#0D0D0D] dark:text-white text-[12.5px] font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Add Skill</span>
              </button>

              {status?.allowCustomUserServers && (
                <button
                  type="button"
                  onClick={() => openCustomServerModal()}
                  className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-white text-[12.5px] font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Custom MCP</span>
                </button>
              )}
            </div>
          </header>

          {/* Scrollable Unified Plugins Hub Content */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-10">
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Search Bar */}
              <div className="flex items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-[18px] h-[18px] text-[#7A7A80] dark:text-[#9A9AA2] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search plugins, connectors & skills"
                    aria-label="Search plugins, connectors and skills"
                    className="w-full h-[46px] pl-11 pr-10 rounded-[14px] border border-[#DCDCE0] dark:border-[#343438] bg-white dark:bg-[#222224] text-[15px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white/70 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#8E8E93] hover:text-[#0D0D0D] dark:hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (hubTab === 'skills' || !status?.allowCustomUserServers) {
                      setEditingSkill(null);
                      setSkillsModalMode('create');
                      setSkillsModalOpen(true);
                    } else {
                      openCustomServerModal();
                    }
                  }}
                  aria-label={hubTab === 'skills' || !status?.allowCustomUserServers ? 'Create Custom Skill' : 'Add Custom MCP Server'}
                  className="sm:hidden w-[46px] h-[46px] rounded-[14px] bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>

              {/* Top-Level Hub Tabs (All, Connectors, Skills, Plugins) */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div
                  role="tablist"
                  aria-label="Plugins hub sections"
                  className="flex items-center gap-1.5 overflow-x-auto zelora-no-scrollbar py-0.5 -mx-1 px-1"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'connectors', label: 'Connectors' },
                      { id: 'skills', label: `Skills${skills.length > 0 ? ` (${skills.length})` : ''}` },
                      { id: 'plugins', label: `Plugins (${builtinPluginCount})` },
                    ] as const
                  ).map((item) => {
                    const selected = hubTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setHubTab(item.id)}
                        className={`px-3.5 py-1.5 rounded-full text-[13.5px] whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                          selected
                            ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] font-semibold'
                            : 'bg-black/[0.04] dark:bg-white/[0.06] text-[#525258] dark:text-[#A1A1AA] font-medium hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/[0.07] dark:hover:bg-white/[0.1]'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                <div className="hidden sm:flex items-center gap-2 text-[12px] text-[#6E6E73] dark:text-[#9A9AA2] whitespace-nowrap shrink-0 tabular-nums">
                  <span>{activeCount} connectors active</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeSkillsCount} skills active</span>
                  <span aria-hidden="true">·</span>
                  <span>{connectedCount} ready</span>
                </div>
              </div>

              {/* Category Filter Strip for Connectors tab */}
              {hubTab === 'connectors' && (
                <div
                  role="tablist"
                  aria-label="Connector categories"
                  className="flex items-center gap-1.5 overflow-x-auto zelora-no-scrollbar py-0.5 -mx-1 px-1"
                >
                  {CATEGORIES.map((cat) => {
                    const selected = activeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActiveCategory(cat)}
                        className={`px-3.5 py-1.5 rounded-full text-[13px] whitespace-nowrap shrink-0 transition-colors ${
                          selected
                            ? 'bg-[#E4E4E7] dark:bg-[#323236] text-[#0D0D0D] dark:text-white font-semibold'
                            : 'text-[#525258] dark:text-[#A1A1AA] font-medium hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {feedback && (
                <div
                  className={`flex items-start gap-2.5 rounded-2xl px-4 py-3 text-xs ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25'
                      : 'bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/25'
                  }`}
                >
                  {feedback.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  )}
                  <span className="flex-1 leading-relaxed">{feedback.text}</span>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    aria-label="Dismiss notice"
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Custom Skills Section (Always accessible for all users in All & Skills tabs) */}
              {(hubTab === 'all' || hubTab === 'skills') && (
                <section aria-label="Custom Skills" className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <div className="min-w-0">
                      <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white">
                        Custom Skills
                      </h2>
                      <p className="text-[12px] text-[#6E6E73] dark:text-[#A1A1AA] tabular-nums">
                        {activeSkillsCount}/{MAX_ACTIVE_SKILLS_PER_CHAT} active in chat · ChatGPT, Gemini &amp; Claude compatible
                      </p>
                    </div>
                    {filteredSkills.length > 0 && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSkill(null);
                            setSkillsModalMode('import');
                            setSkillsModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white dark:bg-[#242428] hover:bg-[#F3F3F5] dark:hover:bg-[#2E2E34] text-[12px] font-semibold text-[#0D0D0D] dark:text-white transition-colors whitespace-nowrap shrink-0"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Import .skill / MD</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSkill(null);
                            setSkillsModalMode('create');
                            setSkillsModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-white text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create Skill</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {skillsLoading && skills.length === 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                      {[0, 1].map((i) => (
                        <div
                          key={i}
                          className="h-[86px] rounded-[18px] bg-white dark:bg-[#222224] border border-black/[0.05] dark:border-white/[0.06] px-4 py-4 flex items-center gap-3.5 animate-pulse"
                        >
                          <div className="w-10 h-10 rounded-[12px] bg-[#EFEFF1] dark:bg-[#2E2E32] shrink-0" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-32 rounded bg-[#EFEFF1] dark:bg-[#2E2E32]" />
                            <div className="h-3 w-4/5 rounded bg-[#F4F4F6] dark:bg-[#2A2A2E]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : filteredSkills.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                      {filteredSkills.map((skill) => {
                        const isActive = skill.isEnabled && selectedSkillIds.includes(skill.id);
                        const limitReached =
                          !isActive && activeSkillsCount >= MAX_ACTIVE_SKILLS_PER_CHAT;
                        return (
                          <div
                            key={skill.id}
                            className={`rounded-[18px] border px-4 py-3.5 flex items-start gap-3.5 transition-all duration-150 shadow-[0_1px_2px_rgba(0,0,0,0.02)] ${
                              isActive
                                ? 'border-emerald-500/35 bg-emerald-50/45 dark:bg-emerald-500/8'
                                : 'border-black/[0.055] dark:border-white/[0.07] bg-white dark:bg-[#222224]'
                            }`}
                          >
                            <div className="w-10 h-10 mt-0.5 rounded-[12px] border border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#2B2B2E] flex items-center justify-center shrink-0">
                              <Sparkles
                                className={`w-4.5 h-4.5 ${
                                  isActive
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-[#52525B] dark:text-[#A1A1AA]'
                                }`}
                              />
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-[#F5F5F7] truncate">
                                  {skill.name}
                                </span>
                                <span className="text-[11.5px] text-[#6E6E73] dark:text-[#9A9AA2] whitespace-nowrap">
                                  · {SKILL_SOURCE_LABELS[skill.sourceType]}
                                </span>
                                {isActive && (
                                  <span className="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                    · Active
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-[13px] leading-[1.42] text-[#636366] dark:text-[#A1A1AA] line-clamp-2">
                                {skill.description || skill.instructions}
                              </p>

                              <div className="mt-2.5 flex items-center gap-2">
                                {confirmDeleteSkillId === skill.id ? (
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteSkillId(null)}
                                      className="text-[11.5px] text-[#6E6E73] dark:text-[#A1A1AA] hover:underline whitespace-nowrap"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingSkillId === skill.id}
                                      onClick={() => void handleDeleteSkill(skill)}
                                      className="px-2.5 py-0.5 rounded-md text-[11.5px] font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {deletingSkillId === skill.id ? 'Deleting...' : 'Confirm Delete'}
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingSkill(skill);
                                        setSkillsModalMode('edit');
                                        setSkillsModalOpen(true);
                                      }}
                                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white whitespace-nowrap"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Edit</span>
                                    </button>
                                    <span aria-hidden="true" className="text-[#D4D4D8] dark:text-[#3F3F46]">
                                      ·
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteSkillId(skill.id)}
                                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-red-600 dark:text-red-400 hover:underline whitespace-nowrap"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>Delete</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              role="switch"
                              aria-checked={isActive}
                              aria-label={`Toggle skill ${skill.name} in chat`}
                              disabled={limitReached}
                              title={
                                limitReached
                                  ? `Maximum ${MAX_ACTIVE_SKILLS_PER_CHAT} skills active at once`
                                  : isActive
                                    ? 'Disable in chat'
                                    : 'Enable in chat'
                              }
                              onClick={() => toggleSkillActiveInChat(skill.id)}
                              className={`mt-1 relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                                isActive ? 'bg-emerald-600' : 'bg-[#D6D6DA] dark:bg-[#46464C]'
                              }`}
                            >
                              <span
                                className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition-transform ${
                                  isActive ? 'translate-x-[21px]' : 'translate-x-[3px]'
                                }`}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : skills.length === 0 && !onlyConnectedFilter && !normalizedQuery ? (
                    <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-r from-emerald-500/[0.08] via-white to-white dark:from-emerald-500/[0.12] dark:via-[#202026] dark:to-[#202026] px-5 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_2px_12px_rgba(16,185,129,0.06)]">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-emerald-500/15 ring-1 ring-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                          <BookOpen className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[14.5px] font-semibold text-[#0D0D0D] dark:text-white">
                            Install ChatGPT, Gemini Gem, or Claude Skills
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-[#6E6E73] dark:text-[#A1A1AA] leading-relaxed">
                            Import <code className="font-mono">.skill</code> ZIP packages, <code className="font-mono">SKILL.md</code> files, or paste custom system instructions to apply across every model.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSkill(null);
                            setSkillsModalMode('import');
                            setSkillsModalOpen(true);
                          }}
                          className="h-9 px-3.5 rounded-full border border-black/[0.1] dark:border-white/[0.14] bg-white dark:bg-[#2A2A2E] text-[12.5px] font-semibold text-[#0D0D0D] dark:text-white whitespace-nowrap shrink-0"
                        >
                          Import .skill
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSkill(null);
                            setSkillsModalMode('create');
                            setSkillsModalOpen(true);
                          }}
                          className="h-9 px-3.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-[12.5px] font-semibold whitespace-nowrap shrink-0"
                        >
                          Create Skill
                        </button>
                      </div>
                    </div>
                  ) : hubTab === 'skills' ? (
                    <div className="rounded-[20px] border border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#222224] p-10 text-center space-y-2.5">
                      <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                        No matching skills found
                      </p>
                      <p className="text-xs text-[#6E6E73] dark:text-[#A1A1AA]">
                        Try another keyword or clear active filters.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setOnlyConnectedFilter(false);
                        }}
                        className="mt-1 px-4 py-1.5 rounded-full bg-[#EFEFF1] dark:bg-[#323236] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#E4E4E7] dark:hover:bg-[#3C3C42] transition-colors"
                      >
                        Reset filters
                      </button>
                    </div>
                  ) : null}
                </section>
              )}

              {/* Connectors & Built-in Plugins Section */}
              {(hubTab === 'all' || hubTab === 'connectors' || hubTab === 'plugins') && (
                <>
                  {/* Plan / Disabled Gate */}
                  {loading && !status ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <div
                          key={i}
                          className="h-[86px] rounded-[18px] bg-white dark:bg-[#222224] border border-black/[0.05] dark:border-white/[0.06] px-4 py-4 flex items-center gap-3.5 animate-pulse"
                        >
                          <div className="w-10 h-10 rounded-xl bg-[#EFEFF1] dark:bg-[#2E2E32] shrink-0" />
                          <div className="flex-1 space-y-2">
                            <div className="h-4 w-32 rounded bg-[#EFEFF1] dark:bg-[#2E2E32]" />
                            <div className="h-3 w-4/5 rounded bg-[#F4F4F6] dark:bg-[#2A2A2E]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : status && !status.enabled ? (
                    <div className="rounded-[22px] border border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#222224] p-10 text-center space-y-2">
                      <Lock className="w-6 h-6 mx-auto text-[#7A7A80]" />
                      <p className="text-sm font-semibold">Connectors &amp; Plugins Are Paused</p>
                      <p className="text-xs text-[#6E6E73] dark:text-[#A1A1AA]">
                        Your workspace administrator has temporarily disabled MCP connectors.
                      </p>
                    </div>
                  ) : status && !status.planAllowed ? (
                    <div className="rounded-[22px] border border-[#2563EB]/20 bg-white dark:bg-[#222224] p-8 text-center space-y-3">
                      <Sparkles className="w-6 h-6 mx-auto text-[#2563EB] dark:text-[#7AB3FF]" />
                      <div>
                        <h2 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
                          Upgrade to Unlock Live Connectors &amp; MCP Plugins
                        </h2>
                        <p className="mt-1 text-xs text-[#636366] dark:text-[#A1A1AA] max-w-md mx-auto leading-relaxed">
                          Connect live web search, Context7 docs, GitHub codebases, HubSpot, Slack, Notion, Shopify, Supabase, and custom HTTPS MCP servers.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenUpgrade}
                        className="px-5 py-2.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                      >
                        View Plans &amp; Upgrade
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Extra Custom / Workspace Plugins */}
                      {filteredExtraServers.length > 0 && (
                        <div className="space-y-2">
                          <p className="px-0.5 text-[14px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white">
                            Custom &amp; Workspace Plugins
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                            {filteredExtraServers.map((srv) => {
                              const isActive = selectedIds.includes(srv.id) && srv.enabled;
                              return (
                                <div
                                  key={srv.id}
                                  className="group w-full rounded-[18px] border border-black/[0.055] dark:border-white/[0.07] hover:border-black/[0.12] dark:hover:border-white/[0.15] bg-white dark:bg-[#222224] px-4 py-3.5 flex items-center gap-3.5 transition-all duration-150 shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedDetailTarget({ kind: 'server', serverId: srv.id })
                                    }
                                    className="flex-1 min-w-0 flex items-start gap-3.5 text-left"
                                  >
                                    <div className="w-10 h-10 mt-0.5 rounded-[12px] border border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#2B2B2E] flex items-center justify-center shrink-0">
                                      <BrandConnectorLogo
                                        iconKey={resolveConnectorIconKey(srv.name, srv.connectorType)}
                                        size="md"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[15.5px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-[#F5F5F7] truncate">
                                          {srv.name}
                                        </span>
                                        {srv.scope === 'global' && <VerifiedSealIcon />}
                                      </div>
                                      <p className="mt-0.5 text-[13.5px] leading-[1.42] text-[#636366] dark:text-[#A1A1AA] line-clamp-2">
                                        {srv.description || srv.endpointUrl}
                                      </p>
                                    </div>
                                  </button>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={isActive}
                                      aria-label={`Toggle ${srv.name} in chat`}
                                      onClick={() => toggleActiveInChat(srv.id)}
                                      className={`relative inline-flex h-[24px] w-[42px] items-center rounded-full transition-colors ${
                                        isActive ? 'bg-[#2563EB]' : 'bg-[#D6D6DA] dark:bg-[#46464C]'
                                      }`}
                                    >
                                      <span
                                        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition-transform ${
                                          isActive ? 'translate-x-[21px]' : 'translate-x-[3px]'
                                        }`}
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedDetailTarget({ kind: 'server', serverId: srv.id })
                                      }
                                      aria-label={`Open ${srv.name} details`}
                                      className="p-1 text-[#9A9AA2] group-hover:text-[#111111] dark:group-hover:text-white transition-colors"
                                    >
                                      <ChevronRight className="w-[18px] h-[18px]" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Curated Connectors / Built-in Plugins Grid */}
                      {filteredPresetRows.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between px-0.5">
                            <div className="flex items-center gap-2">
                              <Puzzle className="w-4 h-4 text-[#6E6E73] dark:text-[#A1A1AA]" />
                              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white">
                                {hubTab === 'plugins'
                                  ? 'Built-in Workspace Plugins'
                                  : 'App Connectors & Built-in Plugins'}
                              </h2>
                            </div>
                            <span className="text-[12px] text-[#6E6E73] dark:text-[#9A9AA2] tabular-nums">
                              {filteredPresetRows.length} available
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                            {filteredPresetRows.map(({ preset, server }) => {
                              const isConnected = Boolean(server && server.enabled);
                              const isActiveInChat = Boolean(
                                server && selectedIds.includes(server.id) && server.enabled
                              );

                              return (
                                <div
                                  key={preset.presetId}
                                  className={`group w-full rounded-2xl border px-4 py-3.5 flex items-center gap-3.5 transition-all duration-150 ${
                                    isActiveInChat
                                      ? 'border-[#2563EB]/35 bg-[#F2F7FF]/80 dark:bg-[#1A2538]/75 shadow-[0_4px_16px_rgba(37,99,235,0.1)]'
                                      : 'border-black/[0.07] dark:border-white/[0.08] hover:border-black/[0.15] dark:hover:border-white/[0.18] bg-white dark:bg-[#222228] hover:bg-[#FCFCFE] dark:hover:bg-[#282830] shadow-[0_1px_3px_rgba(0,0,0,0.04)] hover:shadow-[0_8px_24px_rgba(0,0,0,0.14)]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedDetailTarget({
                                        kind: 'preset',
                                        presetId: preset.presetId,
                                      })
                                    }
                                    className="flex-1 min-w-0 flex items-start gap-3.5 text-left"
                                  >
                                    <div className="w-11 h-11 mt-0.5 rounded-xl border border-black/[0.07] dark:border-white/[0.1] bg-[#F4F5F8] dark:bg-[#18181C] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                                      <BrandConnectorLogo iconKey={preset.iconKey} size="md" />
                                    </div>

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[15.5px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-[#F5F5F7] truncate">
                                          {preset.name}
                                        </span>
                                        {preset.verified && <VerifiedSealIcon />}
                                        {preset.interactive && (
                                          <span className="px-2 py-0.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] text-[10.5px] font-medium text-[#52525B] dark:text-[#D4D4D8] whitespace-nowrap">
                                            In-chat UI
                                          </span>
                                        )}
                                        {preset.defaultAuto && isActiveInChat && (
                                          <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/12 text-[10.5px] font-semibold text-[#2563EB] dark:text-[#7AB3FF] whitespace-nowrap">
                                            Auto
                                          </span>
                                        )}
                                      </div>
                                      <p className="mt-1 text-[13.5px] leading-[1.42] text-[#636366] dark:text-[#A1A1AA] line-clamp-2">
                                        {preset.description}
                                      </p>
                                    </div>
                                  </button>

                                  <div className="flex items-center gap-2 shrink-0">
                                    {isConnected && server ? (
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={isActiveInChat}
                                        aria-label={`Toggle ${preset.name} in chat`}
                                        onClick={() => toggleActiveInChat(server.id)}
                                        className={`relative inline-flex h-[24px] w-[42px] items-center rounded-full transition-colors ${
                                          isActiveInChat ? 'bg-[#2563EB]' : 'bg-[#D6D6DA] dark:bg-[#46464C]'
                                        }`}
                                      >
                                        <span
                                          className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-xs transition-transform ${
                                            isActiveInChat ? 'translate-x-[21px]' : 'translate-x-[3px]'
                                          }`}
                                        />
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedDetailTarget({
                                          kind: 'preset',
                                          presetId: preset.presetId,
                                        })
                                      }
                                      aria-label={`Open ${preset.name} details`}
                                      className="p-1 text-[#9A9AA2] group-hover:text-[#111111] dark:group-hover:text-white transition-colors"
                                    >
                                      <ChevronRight className="w-[18px] h-[18px]" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {filteredPresetRows.length === 0 &&
                        filteredExtraServers.length === 0 &&
                        (hubTab !== 'all' || filteredSkills.length === 0) && (
                          <div className="rounded-[20px] border border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#222224] p-10 text-center space-y-2.5">
                            <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                              No matching plugins or connectors found
                            </p>
                            <p className="text-xs text-[#6E6E73] dark:text-[#A1A1AA]">
                              Try another keyword or connect any custom HTTPS MCP endpoint directly.
                            </p>
                            {(searchQuery || onlyConnectedFilter || activeCategory !== 'All') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchQuery('');
                                  setActiveCategory('All');
                                  setOnlyConnectedFilter(false);
                                }}
                                className="mt-1 px-4 py-1.5 rounded-full bg-[#EFEFF1] dark:bg-[#323236] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#E4E4E7] dark:hover:bg-[#3C3C42] transition-colors"
                              >
                                Reset filters
                              </button>
                            )}
                          </div>
                        )}

                      {/* Separate Custom Remote MCP Card */}
                      {status?.allowCustomUserServers && (
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={() => openCustomServerModal()}
                            className="w-full rounded-[18px] border border-dashed border-[#CFCFD5] dark:border-[#3D3D42] hover:border-[#2563EB] dark:hover:border-[#7AB3FF] bg-white/80 dark:bg-[#202022] px-4 py-4 flex items-center justify-between gap-3 transition-colors text-left"
                          >
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="w-10 h-10 rounded-[12px] bg-[#EBF3FF] dark:bg-[#1E314F] text-[#2563EB] dark:text-[#8FB7FF] flex items-center justify-center shrink-0">
                                <Plus className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-[14.5px] font-semibold text-[#0D0D0D] dark:text-white">
                                  Add Custom Remote MCP Plugin
                                </p>
                                <p className="text-[12.5px] text-[#6E6E73] dark:text-[#A1A1AA] tabular-nums">
                                  Connect any public HTTPS Streamable HTTP / SSE MCP server · {customCount}/{status.maxCustomServersPerUser} used
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-[18px] h-[18px] text-[#9A9AA2] shrink-0" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Separate Custom MCP Server Connection Modal */}
      {showCustomModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Custom MCP Server"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowCustomModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-[440px] rounded-t-[26px] sm:rounded-[24px] border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#222224] shadow-[0_24px_64px_rgba(0,0,0,0.28)] overflow-hidden max-h-[88vh] flex flex-col"
          >
            <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center">
              <div className="w-10 h-1 rounded-full bg-[#D8D8DC] dark:bg-[#48484E]" />
            </div>

            <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-[12px] border border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#2C2C30] flex items-center justify-center shrink-0">
                  <Plug className="w-5 h-5 text-[#2563EB] dark:text-[#7AB3FF]" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                    Custom Remote MCP
                  </h2>
                  <p className="text-[12px] text-[#6E6E73] dark:text-[#A1A1AA]">
                    Connect any HTTPS MCP URL with optional token
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomModal(false)}
                aria-label="Close custom MCP modal"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#6E6E73] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConnectCustomServer} className="p-5 overflow-y-auto space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#3A3A3E] dark:text-[#D4D4D8] mb-1">
                  Connector Name
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. My Workspace MCP"
                  className="w-full px-3 py-2.5 rounded-xl border border-[#DCDCE0] dark:border-[#3C3C42] bg-white dark:bg-[#18181A] text-sm text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3A3A3E] dark:text-[#D4D4D8] mb-1">
                  MCP Server URL (HTTPS)
                </label>
                <input
                  type="url"
                  required
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="w-full px-3 py-2.5 rounded-xl border border-[#DCDCE0] dark:border-[#3C3C42] bg-white dark:bg-[#18181A] text-xs font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="grid grid-cols-5 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-[#636366] dark:text-[#A1A1AA] mb-1">
                    Header Name
                  </label>
                  <input
                    type="text"
                    value={formHeaderName}
                    onChange={(e) => setFormHeaderName(e.target.value)}
                    placeholder="Authorization"
                    className="w-full px-2.5 py-2 rounded-xl border border-[#DCDCE0] dark:border-[#3C3C42] bg-white dark:bg-[#18181A] text-xs font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="col-span-3">
                  <label className="block text-[11px] font-medium text-[#636366] dark:text-[#A1A1AA] mb-1">
                    API / Bearer Token
                  </label>
                  <input
                    type="password"
                    value={formHeaderValue}
                    onChange={(e) => setFormHeaderValue(e.target.value)}
                    placeholder="Optional secret token"
                    className="w-full px-2.5 py-2 rounded-xl border border-[#DCDCE0] dark:border-[#3C3C42] bg-white dark:bg-[#18181A] text-xs font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <p className="flex items-start gap-1.5 text-[11.5px] text-[#6E6E73] dark:text-[#A1A1AA] leading-snug">
                <KeyRound className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  {customHint ||
                    'Public HTTPS MCP endpoints only. Tokens are AES-256 encrypted on the server.'}
                </span>
              </p>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-full bg-[#0D0D0D] hover:bg-[#232325] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E8E8EA] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Connecting &amp; Discovering Tools...</span>
                  </>
                ) : (
                  <>
                    <Plug className="w-4 h-4" />
                    <span>Connect Custom Server</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      <SkillsManagerModal
        open={skillsModalOpen}
        initialMode={skillsModalMode}
        editingSkill={editingSkill}
        onClose={() => {
          setSkillsModalOpen(false);
          setEditingSkill(null);
        }}
        onSkillSaved={handleSkillSaved}
      />
    </div>
  );
}
