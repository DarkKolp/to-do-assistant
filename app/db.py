from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import settings

engine = create_engine(settings.database_url)

SessionLocal = sessionmaker(bind=engine)


def get_session():
    # Uma sessão por pedido: abre quando o pedido chega, fecha quando acaba.
    with SessionLocal() as session:
        yield session
