// Trap "for": removing inside a for-in loop throws.
fun main() {
    val xs = mutableListOf(-1, 2, -3, 4)
    for (x in xs) {
        if (x <= 0) xs.remove(x)
    }
    println(xs)
}
