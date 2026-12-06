// Without an operator the compiler refuses the call on a nullable user.
class User(val name: String)

fun findUser(id: Int): User? = if (id == 1) User("Ana") else null

fun main() {
    val user = findUser(2)
    println(user.name)
}
