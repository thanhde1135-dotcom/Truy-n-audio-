import os, re, ipaddress, socket
from urllib.parse import urlparse
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel, HttpUrl
from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig, CacheMode

app=FastAPI(title="Novel Audio Crawl4AI")
TOKEN=os.getenv("FASTAPI_TOKEN","")
def auth(value):
    if TOKEN and value != f"Bearer {TOKEN}": raise HTTPException(401,"Unauthorized")
def public_url(url):
    p=urlparse(str(url))
    if p.scheme not in ("http","https"): raise HTTPException(400,"Only http/https URLs")
    host=p.hostname
    try:
        ips=socket.getaddrinfo(host,p.port or (443 if p.scheme=="https" else 80))
        for item in ips:
            ip=ipaddress.ip_address(item[4][0])
            if not ip.is_global: raise HTTPException(400,"Private/internal network targets are blocked")
    except socket.gaierror: raise HTTPException(400,"Cannot resolve host")
class ExtractRequest(BaseModel):
    url: HttpUrl
@app.get("/health")
async def health(): return {"ok":True,"service":"crawl4ai"}
@app.post("/extract")
async def extract(body:ExtractRequest, authorization:str|None=Header(default=None)):
    auth(authorization); url=str(body.url); public_url(url)
    try:
        async with AsyncWebCrawler(config=BrowserConfig(headless=True,verbose=False)) as crawler:
            result=await crawler.arun(url=url,config=CrawlerRunConfig(cache_mode=CacheMode.BYPASS,word_count_threshold=20,remove_overlay_elements=True))
        if not result.success: raise HTTPException(502,result.error_message or "Crawl4AI extraction failed")
        content=(result.markdown or "").strip()
        if len(content)<100: raise HTTPException(422,"Extracted page is too short or blocked")
        return {"title":result.metadata.get("title","") if result.metadata else "", "text":content,"characters":len(content),"source":"Crawl4AI"}
    except HTTPException: raise
    except Exception as e: raise HTTPException(502,str(e))
