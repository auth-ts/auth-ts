import { type AsyncAdapter, AsyncDatabase, Rows } from "@pilcrowjs/db-query";

export interface DatabaseStatement {
  statement: string;
  params: unknown[];
}

export interface DatabaseAdapter extends AsyncAdapter<unknown> {
  transaction(statements: DatabaseStatement[]): Promise<unknown[][][]>;
}

export class Database extends AsyncDatabase<unknown> {
  private transactionAdapter: DatabaseAdapter;

  constructor(adapter: DatabaseAdapter) {
    super(adapter);
    this.transactionAdapter = adapter;
  }

  public async transaction(statements: DatabaseStatement[]): Promise<Rows[]> {
    const results = await this.transactionAdapter.transaction(statements);
    return results.map((result) => new Rows(result));
  }
}

export function isConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed|FOREIGN KEY constraint failed/.test(error.message)
  );
}

export async function cleanDatabase(database: Database): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const signupCreationThreshold = now - 60 * 60;
  const passkeySigninAttemptCreationThreshold = now - 60 * 60;

  await database.transaction([
    {
      statement: "DELETE FROM signup_session WHERE createdAt <= ?",
      params: [signupCreationThreshold],
    },
    {
      statement: "DELETE FROM passkey_signin_attempt WHERE createdAt <= ?",
      params: [passkeySigninAttemptCreationThreshold],
    },
  ]);
}
