import pytest

from conftest import is_local


@pytest.mark.parametrize("url", [
    "postgresql://postgres@127.0.0.1:5432/postgres",
    "postgresql://localhost/scratch",
    "postgres://[::1]:5432/scratch",
])
def test_an_address_on_this_machine_is_accepted(url):
    assert is_local(url)


@pytest.mark.parametrize("url", [
    "postgresql://localhost:5998/x?service=far",
    "postgresql://localhost#@127.0.0.2:5999/x",
    "postgresql://localhost?@127.0.0.2:5999/x",
    "postgresql://localhost:5998/x?application_name=a#&host=127.0.0.2",
    "postgresql://localhost:5998/x#?host=127.0.0.2",
    "postgresql://db.example.com/scratch",
    "postgresql:///scratch",
    "postgresql://localhost,db.example.com/scratch",
    "postgresql://localhost/scratch\n",
])
def test_any_other_address_is_refused(url):
    assert not is_local(url)
