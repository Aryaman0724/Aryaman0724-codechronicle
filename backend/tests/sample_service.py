import os
from billing import charge_customer


class PaymentProcessor:
    def run(self, amount: int) -> bool:
        return charge_customer(amount)


def helper_ping() -> str:
    return os.getenv("ENV", "dev")
