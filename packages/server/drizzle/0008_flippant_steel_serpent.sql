ALTER TABLE "transactions" DROP CONSTRAINT "transactions_expense_earning_shape";--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_expense_earning_shape" CHECK ("transactions"."type" not in ('expense','earning') or (
        "transactions"."amount" >= 0 and "transactions"."destination_account_id" is null and "transactions"."fee" is null
        and "transactions"."destination_currency" is null and "transactions"."destination_amount" is null));