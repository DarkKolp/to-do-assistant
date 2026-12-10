from fastapi import FastAPI

app = FastAPI()

@app.get("/health")

def check_status():
    return {"status": "ok"}