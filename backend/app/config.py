from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./leadatlas.db"
    overpass_url: str = "https://overpass-api.de/api/interpreter"
    http_timeout_seconds: float = 10.0
    contact_email: str = "set-CONTACT_EMAIL-in-env"
    cors_origins: str = "http://localhost:5173"
    pagespeed_enabled: bool = False
    pagespeed_api_key: str = ""

    @property
    def user_agent(self) -> str:
        return f"LeadAtlas/0.1 (+{self.contact_email})"


settings = Settings()
