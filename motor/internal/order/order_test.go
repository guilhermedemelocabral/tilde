package order

import (
	"reflect"
	"testing"
)

func TestMoveTwoDown(t *testing.T) {
	got, err := Move([]string{"a", "b", "c", "d"}, 0, 2)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"b", "c", "a", "d"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Move = %v, quer %v", got, want)
	}
}

func TestMoveLastToFirst(t *testing.T) {
	got, err := Move([]string{"a", "b", "c", "d"}, 3, -3)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"d", "a", "b", "c"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Move = %v, quer %v", got, want)
	}
}

func TestMoveOneIsNeighbourSwap(t *testing.T) {
	got, err := Move([]string{"a", "b", "c"}, 1, 1)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "c", "b"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Move = %v, quer %v", got, want)
	}
}

func TestMoveDoesNotChangeInput(t *testing.T) {
	in := []string{"a", "b", "c"}
	if _, err := Move(in, 0, 1); err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "b", "c"}; !reflect.DeepEqual(in, want) {
		t.Fatalf("entrada mudou para %v", in)
	}
}

func TestMoveInvalidIsError(t *testing.T) {
	list := []string{"a", "b", "c", "d"}
	cases := []struct {
		name        string
		from, delta int
	}{
		{"delta zero", 1, 0},
		{"from negativo", -1, 1},
		{"from igual ao tamanho", 4, -1},
		{"destino 4", 0, 4},
		{"destino negativo", 1, -2},
	}
	for _, c := range cases {
		if _, err := Move(list, c.from, c.delta); err == nil {
			t.Fatalf("%s: esperava erro", c.name)
		}
	}
}
