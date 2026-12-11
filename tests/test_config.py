from app.config import settings

def test_config_url(): 
    db_url = settings.database_url
    assert db_url.startswith("postgresql")
