export const onboardingOptions = {
  companySizes: [
    { label: '1-10 people', teamSize: 8 },
    { label: '11-30 people', teamSize: 20 },
    { label: '31-50 people', teamSize: 40 },
    { label: '51-100 people', teamSize: 75 },
    { label: '100+ people', teamSize: 150 },
  ],
  countries: ['Pakistan', 'United Arab Emirates', 'Saudi Arabia', 'United Kingdom', 'United States', 'Other'],
  industries: ['Software & Technology', 'Information Technology Services', 'Finance & Banking', 'Healthcare', 'Education', 'Retail & E-commerce', 'Telecommunications', 'Manufacturing', 'Consulting & Professional Services', 'Other'],
  locations: ['Lahore, Pakistan', 'Karachi, Pakistan', 'Islamabad, Pakistan', 'Dubai, UAE', 'London, UK', 'New York, USA', 'Other'],
  currencies: ['PKR — Pakistani Rupee', 'USD — US Dollar', 'AED — UAE Dirham', 'GBP — British Pound', 'EUR — Euro'],
  workWeeks: ['Monday – Friday', 'Monday – Saturday', 'Sunday – Thursday'],
  timezones: ['Asia/Karachi (PKT)', 'Asia/Dubai (GST)', 'Europe/London (GMT)', 'America/New_York (EST)'],
  thresholds: ['80% healthy', '90% healthy', '100% healthy'],
  inviteRoles: ['Admin', 'Portfolio Manager', 'Project Manager', 'Team Member', 'HR & Operations Manager', 'Finance Manager', 'QA Engineer'],
  importFields: {
    projects: [
      { key: 'name', label: 'Project name', required: true },
      { key: 'start_date', label: 'Start date (YYYY-MM-DD)', required: false },
      { key: 'end_date', label: 'End date (YYYY-MM-DD)', required: false },
      { key: 'budget', label: 'Budget', required: false },
      { key: 'status', label: 'Status', required: false },
    ],
    employees: [
      { key: 'name', label: 'Employee name', required: true },
      { key: 'role', label: 'Job role', required: true },
      { key: 'department', label: 'Department', required: true },
      { key: 'weekly_capacity', label: 'Weekly capacity (hours)', required: true },
    ],
  },
  defaults: {
    companySize: '31-50 people',
    country: 'Pakistan',
    location: 'Lahore, Pakistan',
    currency: 'PKR — Pakistani Rupee',
    workWeek: 'Monday – Friday',
    hoursPerDay: 8,
    timezone: 'Asia/Karachi (PKT)',
    threshold: '90% healthy',
    inviteRole: 'Project Manager',
  },
} as const

export const onboardingDemoData = {
  projects: [
    { name: 'Atlas Commerce', start_date: '2026-11-01', end_date: '2027-03-31', budget: '50000', status: 'active' },
    { name: 'Nova Mobile', start_date: '2026-11-10', end_date: '2027-04-30', budget: '35000', status: 'planning' },
  ],
  employees: [
    { name: 'Ayesha Malik', role: 'Frontend Developer', department: 'Engineering', weekly_capacity: '40' },
    { name: 'Hamza Iqbal', role: 'QA Engineer', department: 'Quality Assurance', weekly_capacity: '40' },
  ],
}
