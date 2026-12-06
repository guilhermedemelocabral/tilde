package sshuri

import "testing"

func TestParse(t *testing.T) {
	cases := []struct {
		in      string
		user    string
		host    string
		port    int
		path    string
		wantErr bool
	}{
		{in: "ssh://usuario@100.64.0.2/home/usuario", user: "usuario", host: "100.64.0.2", port: 22, path: "/home/usuario"},
		{in: "ssh://root@100.64.0.1:2222", user: "root", host: "100.64.0.1", port: 2222, path: ""},
		{in: "ssh://root@[fd7a::1]:22/x", user: "root", host: "fd7a::1", port: 22, path: "/x"},
		{in: "ssh://100.1.1.1", wantErr: true},
		{in: "http://a@b", wantErr: true},
		{in: "ssh://@100.1.1.1", wantErr: true},
		{in: "ssh://root@100.1.1.1:99999", wantErr: true},
	}
	for _, c := range cases {
		user, host, port, path, err := Parse(c.in)
		if c.wantErr {
			if err == nil {
				t.Errorf("Parse(%q): expected error, got user=%q host=%q port=%d path=%q", c.in, user, host, port, path)
			}
			continue
		}
		if err != nil {
			t.Errorf("Parse(%q): unexpected error: %v", c.in, err)
			continue
		}
		if user != c.user || host != c.host || port != c.port || path != c.path {
			t.Errorf("Parse(%q) = %q, %q, %d, %q; want %q, %q, %d, %q",
				c.in, user, host, port, path, c.user, c.host, c.port, c.path)
		}
	}
}
