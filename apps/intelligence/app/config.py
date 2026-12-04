from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql://postgres:postgres@127.0.0.1:5432/clientsphere"
    intelligence_port: int = 8000
    intelligence_service_token: str = "replace-with-internal-service-token-dev"
    pg_ssl: bool = False
    log_level: str = "INFO"

    model_config = {"env_file": ".env", "extra": "ignore"}


settings = Settings()
