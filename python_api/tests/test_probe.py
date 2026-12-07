from python_api.probe import login_page_reached

def test_probe_rejects_block_pages_and_redirects():
    url = 'https://web.kamalan.com.tw/weborder#/'
    title = '葛瑪蘭客運 - 網路售票系統'
    assert login_page_reached(200, url, title)
    assert not login_page_reached(403, url, 'Attention Required! | Cloudflare')
    assert not login_page_reached(200, url, 'Just a moment...')
    assert not login_page_reached(200, 'https://example.com/weborder', title)
    assert not login_page_reached(None, url, title)
