import fs from 'node:fs'

// 1. Update solver-service/Dockerfile to run the updated root-level main.py + risk_predictor.py + feasibility_advisor.py
const dockerfile = `FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py risk_predictor.py feasibility_advisor.py ./
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
`
fs.writeFileSync('solver-service/Dockerfile', dockerfile, 'utf8')

// 2. Move stray .md file out of database/migrations so SQL migration runners only see .sql files
if (fs.existsSync('database/migrations/202611250001_expand_workspace_roles.md')) {
  fs.renameSync('database/migrations/202611250001_expand_workspace_roles.md', 'database/202611250001_expand_workspace_roles.md')
}
console.log('Dockerfile & migrations folder cleaned!')
