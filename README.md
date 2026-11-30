# Job Work Tracking Module - Backend

REST API and append-only ledger engine for tracking subcontracted manufacturing job work orders, material dispatches, quality-categorized returns, and reconciliation balances.

## Tech Stack

* Node.js, Express, and TypeScript
* SQLite with better-sqlite3 (WAL mode and immediate write-lock transactions)
* Zod for request payload validation
* Vitest and Supertest for automated integration testing

## Setup and Run Steps

1. Clone the repository: git clone [https://github.com/reshmimenon79-lab/work-tracker-backend.git](https://www.google.com/search?q=https://github.com/reshmimenon79-lab/work-tracker-backend.git)
2. Navigate into the project directory: cd work-tracker-backend
3. Install dependencies: npm install
4. Start the development server on http://localhost:5000: npm run dev
5. Run the automated test suite: npm test

## Key Architecture and Assumptions

* Immutable Append-Only Ledger: Dispatches, returns (accepted, rejected, rework, scrap), and reversals are recorded as immutable ledger entries rather than mutating historical records.
* Derived Balances and Statuses: Dispatched, returned, pending, and remaining quantities as well as order statuses (Pending Dispatch, Partially Dispatched, Fully Dispatched, Closed, Overdue) are computed dynamically from active ledger entries.
* Concurrency Safety: Write operations execute inside immediate SQLite transactions to prevent race conditions or over-dispatching/over-returning under concurrent requests.
* Auto-Seeded Database: On initial startup, the SQLite database initializes automatically with four sample job work orders (JW-1001 through JW-1004).
* Role-Based Access Control (RBAC) Trade-Off: Authentication is omitted for local evaluation simplicity; in production, role middleware would separate Dispatch Operators, Quality Inspectors, and Supervisors (who alone can trigger ledger reversals).
