// Trap "===": compares references, and these are two separate objects.
class P(val x: Int)

fun main() {
    val a = P(1)
    val b = P(1)
    println(a === b)
}
