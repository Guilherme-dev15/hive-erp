# Hive ERP — Plataforma SaaS de Gestão & Vitrine Virtual

O **Hive ERP** é uma plataforma SaaS multitenant voltada a lojas e marcas de varejo (com especialização em joias, semijoias, pratas e acessórios), integrando painel administrativo (PDV, estoque com variações/medidas, financeiro, clientes/CRM, campanhas e estúdio de fotos NeonStudio™) e vitrine pública por subdomínio com pedidos via WhatsApp ou gateway integrado.

## 🚀 Arquitetura (Monorepo)

- `nest-api/`: API REST em **NestJS 11** + **Prisma ORM 5.22** + **PostgreSQL**, com autenticação Firebase JWT, isolamento multitenant estrito por `userId`, billing SaaS via **Asaas**, checkout opcional do lojista via **Mercado Pago** e console operacional stealth (`/api/v2/_internal/ops/*`).
- `app-admin/`: Painel administrativo e landing/legal SPA em **React 18 + TypeScript + Vite + Tailwind CSS**.
- `app-catalogo/`: Vitrine virtual pública multitenant por subdomínio (`*.hiveerp.com.br`) em **React 18 + TypeScript + Vite + Tailwind CSS**.
- `api/`: Adaptadores serverless da Vercel que encapsulam o `nest-api`.

## ⚙️ Setup do Ambiente Local

### Pré-requisitos
- Node.js `20.x` ou superior e `npm`
- Banco PostgreSQL e projeto Firebase Authentication configurados

### 1. Instalação
```bash
npm install
```

### 2. Variáveis de Ambiente
Configure os arquivos `.env` correspondentes em `nest-api/`, `app-admin/` e `app-catalogo/` (consulte os exemplos e a documentação em `docs/`).

### 3. Prisma & Banco de Dados
```bash
cd nest-api
npx prisma migrate deploy
npx prisma generate
```

## 🏃‍♀️ Rodando Localmente

1. **Backend (`nest-api`):**
   ```bash
   npm run start:dev --workspace=nest-api
   ```
2. **Painel Admin (`app-admin`):**
   ```bash
   npm run dev:admin
   ```
3. **Vitrine Pública (`app-catalogo`):**
   ```bash
   npm run dev:catalogo
   ```

## 🧪 Testes, Build & Empacotamento Vercel

- **Testes Frontend (Vitest — root, `app-admin` e `app-catalogo`):**
  ```bash
  npm test -- --run
  ```
- **Testes Backend (Jest — `nest-api` unitário e E2E):**
  ```bash
  npm test --workspace=nest-api
  ```
- **Builds de Produção:**
  ```bash
  npm run build:nest
  npm run build --workspace=app-admin
  npm run build --workspace=app-catalogo
  ```
- **Verificação do pacote Vercel (após `npm run build:vercel`):**
  ```bash
  node scripts/verify-vercel-package.mjs
  ```

## ✅ Qualidade de Código

- **Lint:** `npm run lint`
- **Formatação:** `npm run format`
