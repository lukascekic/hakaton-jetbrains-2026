// Trap "as": casting null to the non-null type User throws.
class User(val name: String)

fun findUser(id: Int): User? = if (id == 1) User("Ana") else null

fun main() {
    val user = findUser(2)
    println((user as User).name)
}
