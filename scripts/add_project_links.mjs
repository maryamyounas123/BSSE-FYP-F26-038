import fs from 'node:fs'

const f = 'src/app/projects/page.tsx'
let s = fs.readFileSync(f, 'utf8')

if (!s.includes("import Link from 'next/link'")) {
  s = s.replace(/(import[^\n]+\n)/, "$1import Link from 'next/link'\n")
}

s = s.replace(
  /<p className="text-\[11px\] font-semibold text-\[#102a55\]">\{project\.name\}<\/p>/,
  `<Link href={\`/projects/overview?project_id=\${project.id}\`} className="text-[11px] font-semibold text-[#102a55] hover:text-[#2868e8] hover:underline">
                          {project.name}
                        </Link>`
)

s = s.replace(
  /<div className="flex justify-end gap-2">/,
  `<div className="flex items-center justify-end gap-2">
                          <Link
                            href={\`/projects/delivery-risk?project_id=\${project.id}\`}
                            className="rounded border border-[#dce3ed] bg-[#f7f9fc] px-2 py-1 text-[9px] font-semibold text-[#102a55] hover:border-[#2868e8] hover:text-[#2868e8]"
                          >
                            Delivery risk
                          </Link>`
)

fs.writeFileSync(f, s, 'utf8')
console.log('Added clickable project name link + Delivery risk action link in /projects!')
