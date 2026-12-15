/**
 * Canonical employee job-title catalogue. These are employment titles, not
 * PortfolioIQ workspace access roles. The department is derived on the server.
 * Existing demo-data titles are retained so current demo employees remain valid.
 */
export const EMPLOYEE_JOB_TITLES = [
  { title: 'Frontend Developer', department: 'Engineering' },
  { title: 'Backend Developer', department: 'Engineering' },
  { title: 'Full-Stack Developer', department: 'Engineering' },
  { title: 'Mobile Developer', department: 'Engineering' },
  { title: 'QA Engineer', department: 'Quality Assurance' },
  { title: 'QA Automation Engineer', department: 'Quality Assurance' },
  { title: 'QA Automation', department: 'Quality Assurance' },
  { title: 'Automation QA', department: 'Quality Assurance' },
  { title: 'QA Analyst', department: 'Quality Assurance' },
  { title: 'UI/UX Designer', department: 'Design' },
  { title: 'UI Designer', department: 'Design' },
  { title: 'UX Designer', department: 'Design' },
  { title: 'UX Researcher', department: 'Design' },
  { title: 'Product Designer', department: 'Design' },
  { title: 'Data Analyst', department: 'Data' },
  { title: 'Data Engineer', department: 'Data' },
  { title: 'Business Analyst', department: 'Product' },
  { title: 'Database Engineer', department: 'Data' },
  { title: 'DevOps Engineer', department: 'Infrastructure' },
  { title: 'Cloud Engineer', department: 'Infrastructure' },
  { title: 'Security Engineer', department: 'Infrastructure' },
  { title: 'Project Coordinator', department: 'Delivery' },
  { title: 'Project Manager', department: 'Delivery' },
  { title: 'Product Owner', department: 'Product' },
  { title: 'Scrum Master', department: 'Delivery' },
  { title: 'Technical Lead', department: 'Engineering' },
  { title: 'HR Manager', department: 'Human Resources & Operations' },
  { title: 'HR Executive', department: 'Human Resources & Operations' },
  { title: 'Finance Manager', department: 'Finance' },
  { title: 'Finance Officer', department: 'Finance' },
  { title: 'Accountant', department: 'Finance' },
] as const

export type EmployeeJobTitle = (typeof EMPLOYEE_JOB_TITLES)[number]['title']

const departmentByTitle = new Map<string, string>(
  EMPLOYEE_JOB_TITLES.map(({ title, department }) => [title, department] as const),
)

export function isEmployeeJobTitle(value: string): value is EmployeeJobTitle {
  return departmentByTitle.has(value)
}

export function departmentForJobTitle(value: string): string | null {
  return departmentByTitle.get(value) ?? null
}
