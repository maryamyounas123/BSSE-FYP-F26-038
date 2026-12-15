-- AUTO-GENERATED SEQUENCES FOR CLEAN BOOTSTRAP
CREATE SEQUENCE IF NOT EXISTS public.allocations_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.audit_events_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.auth_sessions_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.budget_change_requests_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.capacity_alert_resolutions_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.demand_request_history_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.demand_requests_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.employees_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.generated_reports_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.holidays_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.import_runs_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.leaves_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.notifications_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.overload_rules_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.password_reset_tokens_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.projects_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.recommendation_request_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.recommendation_result_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.recommendation_skill_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.requirement_skills_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.skills_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.staffing_decision_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.team_assignment_allocation_links_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.team_assignments_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.team_requirements_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.tenant_invites_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.tenants_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.users_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.weekly_time_entries_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.what_if_scenarios_id_seq;
CREATE SEQUENCE IF NOT EXISTS public.workspace_custom_roles_id_seq;

-- PortfolioIQ Baseline Schema Export
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS "allocations" (
  "id" integer DEFAULT nextval('allocations_id_seq'::regclass) NOT NULL,
  "employee_id" integer NOT NULL,
  "project_id" integer NOT NULL,
  "allocation_hours" numeric(6,2) NOT NULL,
  "week_start" date NOT NULL,
  "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  "tenant_id" integer NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "audit_events" (
  "id" bigint DEFAULT nextval('audit_events_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "actor_id" integer,
  "action" character varying(100) NOT NULL,
  "entity_type" character varying(100) NOT NULL,
  "entity_id" character varying(100),
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "auth_rate_limits" (
  "key" text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "window_start" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "auth_sessions" (
  "id" bigint DEFAULT nextval('auth_sessions_id_seq'::regclass) NOT NULL,
  "user_id" integer NOT NULL,
  "token_hash" character(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "budget_change_requests" (
  "id" bigint DEFAULT nextval('budget_change_requests_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "project_id" integer NOT NULL,
  "title" character varying(180) NOT NULL,
  "requested_amount" numeric(14,2) NOT NULL,
  "reason" text DEFAULT ''::text NOT NULL,
  "status" character varying(16) DEFAULT 'pending'::character varying NOT NULL,
  "requested_by" integer NOT NULL,
  "decided_by" integer,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "capacity_alert_resolutions" (
  "id" bigint DEFAULT nextval('capacity_alert_resolutions_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "employee_id" integer NOT NULL,
  "week_start" date NOT NULL,
  "fingerprint" character varying(255) NOT NULL,
  "resolved_by" integer NOT NULL,
  "resolved_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "demand_request_history" (
  "id" bigint DEFAULT nextval('demand_request_history_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "request_id" bigint NOT NULL,
  "actor_id" integer NOT NULL,
  "action" character varying(32) NOT NULL,
  "comment" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "demand_requests" (
  "id" bigint DEFAULT nextval('demand_requests_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "title" character varying(180) NOT NULL,
  "outcome" text NOT NULL,
  "business_value" character varying(80) NOT NULL,
  "urgency" character varying(80) NOT NULL,
  "skills" text DEFAULT ''::text NOT NULL,
  "target_start" date,
  "target_end" date,
  "budget_cap" numeric(14,2),
  "status" character varying(32) DEFAULT 'business_review'::character varying NOT NULL,
  "submitted_by" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "employee_skills" (
  "employee_id" integer NOT NULL,
  "skill_id" integer NOT NULL,
  "level" character varying(30),
  "level_num" smallint,
  PRIMARY KEY ("employee_id", "skill_id")
);

CREATE TABLE IF NOT EXISTS "employees" (
  "id" integer DEFAULT nextval('employees_id_seq'::regclass) NOT NULL,
  "name" character varying(150) NOT NULL,
  "role" character varying(100),
  "department" character varying(100),
  "weekly_capacity" integer DEFAULT 40 NOT NULL,
  "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  "tenant_id" integer NOT NULL,
  "hourly_rate" numeric(10,2) DEFAULT 0 NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "generated_reports" (
  "id" bigint DEFAULT nextval('generated_reports_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "report_type" character varying(64) NOT NULL,
  "scope_project_id" integer,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "output_format" character varying(16) NOT NULL,
  "snapshot" jsonb NOT NULL,
  "generated_by" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "holidays" (
  "id" integer DEFAULT nextval('holidays_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "holiday_date" date NOT NULL,
  "name" character varying(150) NOT NULL,
  "hours_per_day" numeric(5,2) DEFAULT 8 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "import_runs" (
  "id" bigint DEFAULT nextval('import_runs_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "source_type" character varying(24) NOT NULL,
  "dataset" character varying(32) NOT NULL,
  "mode" character varying(16) NOT NULL,
  "file_name" character varying(255),
  "status" character varying(24) DEFAULT 'completed'::character varying NOT NULL,
  "total_rows" integer DEFAULT 0 NOT NULL,
  "inserted_count" integer DEFAULT 0 NOT NULL,
  "updated_count" integer DEFAULT 0 NOT NULL,
  "failed_count" integer DEFAULT 0 NOT NULL,
  "errors_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "summary_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "jira_connections" (
  "tenant_id" integer NOT NULL,
  "base_url" character varying(512) NOT NULL,
  "user_email" character varying(254) NOT NULL,
  "api_token" text NOT NULL,
  "project_keys" text DEFAULT ''::text NOT NULL,
  "default_weekly_hours" numeric(5,2) DEFAULT 16 NOT NULL,
  "last_tested_at" timestamp with time zone,
  "last_synced_at" timestamp with time zone,
  "updated_by" integer,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("tenant_id")
);

CREATE TABLE IF NOT EXISTS "leaves" (
  "id" integer DEFAULT nextval('leaves_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "employee_id" integer NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "hours_per_day" numeric(5,2) DEFAULT 8 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
  "type" character varying(20) DEFAULT 'Annual'::character varying NOT NULL,
  "reason" text,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" bigint DEFAULT nextval('notifications_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "recipient_id" integer NOT NULL,
  "type" text NOT NULL,
  "message" text NOT NULL,
  "related_leave_id" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  "related_project_id" integer,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "overload_rules" (
  "id" bigint DEFAULT nextval('overload_rules_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "warning_threshold" numeric(5,2) DEFAULT 90 NOT NULL,
  "critical_threshold" numeric(5,2) DEFAULT 100 NOT NULL,
  "consecutive_weeks" integer DEFAULT 1 NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "updated_by" integer NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
  "id" integer DEFAULT nextval('password_reset_tokens_id_seq'::regclass) NOT NULL,
  "user_id" integer NOT NULL,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "project_managers" (
  "project_id" integer NOT NULL,
  "user_id" integer NOT NULL,
  "tenant_id" integer NOT NULL,
  "assigned_by" integer,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("project_id", "user_id")
);

CREATE TABLE IF NOT EXISTS "projects" (
  "id" integer DEFAULT nextval('projects_id_seq'::regclass) NOT NULL,
  "name" character varying(150) NOT NULL,
  "start_date" date,
  "end_date" date,
  "budget" numeric(14,2),
  "status" character varying(30) DEFAULT 'planning'::character varying,
  "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  "tenant_id" integer NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "recommendation_request" (
  "id" bigint DEFAULT nextval('recommendation_request_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "requirement_id" integer NOT NULL,
  "budget_cap" numeric(14,2),
  "min_level" smallint DEFAULT 1 NOT NULL,
  "must_include" int4[] DEFAULT '{}'::integer[] NOT NULL,
  "avoid" int4[] DEFAULT '{}'::integer[] NOT NULL,
  "hours_per_week" numeric(5,2),
  "created_by" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "recommendation_result" (
  "id" bigint DEFAULT nextval('recommendation_result_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "request_id" bigint NOT NULL,
  "rank" integer NOT NULL,
  "status" text NOT NULL,
  "score" integer,
  "cost" numeric(14,2),
  "coverage" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "explanation" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "member_ids" int4[] DEFAULT '{}'::integer[] NOT NULL,
  "solver" text DEFAULT 'cp-sat'::text NOT NULL,
  "solve_ms" numeric(10,1),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "recommendation_skill" (
  "id" bigint DEFAULT nextval('recommendation_skill_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "request_id" bigint NOT NULL,
  "skill_id" integer NOT NULL,
  "required_level_num" smallint NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "requirement_skills" (
  "id" integer DEFAULT nextval('requirement_skills_id_seq'::regclass) NOT NULL,
  "requirement_id" integer,
  "skill_id" integer,
  "required_level" character varying(30),
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "skills" (
  "id" integer DEFAULT nextval('skills_id_seq'::regclass) NOT NULL,
  "name" character varying(100) NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "staffing_decision" (
  "id" bigint DEFAULT nextval('staffing_decision_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "request_id" bigint,
  "case_label" text,
  "decided_by" text NOT NULL,
  "source" text DEFAULT 'pm_benchmark'::text NOT NULL,
  "chosen_member_ids" int4[] DEFAULT '{}'::integer[] NOT NULL,
  "chosen_cost" numeric(14,2),
  "rationale" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "team_assignment_allocation_links" (
  "id" bigint DEFAULT nextval('team_assignment_allocation_links_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "requirement_id" integer NOT NULL,
  "team_assignment_id" integer NOT NULL,
  "employee_id" integer NOT NULL,
  "project_id" integer NOT NULL,
  "allocation_id" integer NOT NULL,
  "week_start" date NOT NULL,
  "target_hours" numeric(8,2) NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "team_assignments" (
  "id" integer DEFAULT nextval('team_assignments_id_seq'::regclass) NOT NULL,
  "requirement_id" integer,
  "employee_id" integer,
  "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "team_requirements" (
  "id" integer DEFAULT nextval('team_requirements_id_seq'::regclass) NOT NULL,
  "project_id" integer NOT NULL,
  "headcount" integer NOT NULL,
  "budget_cap" numeric(14,2),
  "delivery_start" date,
  "delivery_end" date,
  "created_at" timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "tenant_invites" (
  "id" integer DEFAULT nextval('tenant_invites_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "email" text NOT NULL,
  "role" text NOT NULL,
  "status" text DEFAULT 'Pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "token_hash" character(64),
  "expires_at" timestamp with time zone,
  "accepted_at" timestamp with time zone,
  "invited_by" integer,
  "employee_id" integer,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "tenant_settings" (
  "tenant_id" integer NOT NULL,
  "company_size" text,
  "country" text,
  "team_size" integer,
  "location" text,
  "currency" text,
  "work_week" text,
  "hours_per_day" numeric(4,1),
  "timezone" text,
  "capacity_threshold" text,
  "onboarding_completed" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "industry" character varying(120),
  "company_description" text,
  "website" character varying(255),
  "contact_email" character varying(254),
  "contact_phone" character varying(40),
  "logo_url" character varying(2048),
  PRIMARY KEY ("tenant_id")
);

CREATE TABLE IF NOT EXISTS "tenants" (
  "id" integer DEFAULT nextval('tenants_id_seq'::regclass) NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "currency" text DEFAULT 'PKR'::text NOT NULL,
  "team_size" integer,
  "location" text,
  "slug" character varying(180),
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "users" (
  "id" integer DEFAULT nextval('users_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "password_hash" text NOT NULL,
  "role" text NOT NULL,
  "status" text DEFAULT 'Active'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "employee_id" integer,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "weekly_time_entries" (
  "id" bigint DEFAULT nextval('weekly_time_entries_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "employee_id" integer NOT NULL,
  "project_id" integer NOT NULL,
  "week_start" date NOT NULL,
  "hours" numeric(5,2) NOT NULL,
  "notes" text DEFAULT ''::text NOT NULL,
  "status" character varying(16) DEFAULT 'submitted'::character varying NOT NULL,
  "entered_by" integer NOT NULL,
  "decided_by" integer,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "what_if_scenarios" (
  "id" bigint DEFAULT nextval('what_if_scenarios_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "project_id" integer,
  "created_by" integer NOT NULL,
  "title" character varying(180) NOT NULL,
  "inputs" jsonb NOT NULL,
  "results" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "workspace_custom_roles" (
  "id" integer DEFAULT nextval('workspace_custom_roles_id_seq'::regclass) NOT NULL,
  "tenant_id" integer NOT NULL,
  "name" character varying(60) NOT NULL,
  "description" text,
  "created_by" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "workspace_role_permissions" (
  "tenant_id" bigint NOT NULL,
  "role" text NOT NULL,
  "permission_key" text NOT NULL,
  "allowed" boolean NOT NULL,
  "updated_by" bigint,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("tenant_id", "role", "permission_key")
);

CREATE TABLE IF NOT EXISTS "workspace_user_permissions" (
  "tenant_id" bigint NOT NULL,
  "user_id" bigint NOT NULL,
  "permission_key" text NOT NULL,
  "effect" text NOT NULL,
  "updated_by" bigint,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("tenant_id", "user_id", "permission_key")
);

